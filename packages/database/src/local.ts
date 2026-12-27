import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { initializeDatabase } from './initialize.js'
import { nativeDatabase } from './native.js'

const roles = ['admin','app','market'] as const
type Role = typeof roles[number]
const key = (role: Role) => `STOCKLLM_${role.toUpperCase()}_DB_PASSWORD`

async function privatePort() {
  const server = createServer()
  return new Promise<number>((accept,reject) => {
    server.once('error',reject)
    server.listen(0,'127.0.0.1',() => {
      const address = server.address()
      server.close()
      if (address && typeof address !== 'string') accept(address.port)
      else reject(new Error('未找到可用的本机数据库端口。'))
    })
  })
}

export function loadLocalConfig(root: string, desktop: boolean) {
  if (desktop && !process.env.STOCKLLM_HOME) throw new Error('无法确定工作台数据目录。')
  const home = resolve(process.env.STOCKLLM_HOME || join(root,'.stockllm-dev'))
  const file = process.env.STOCKLLM_HOME ? join(home,'database.env') : join(root,'.env.dev')
  const saved = existsSync(file) ? parseEnv(readFileSync(file,'utf8')) : {}
  for (const [name,value] of Object.entries(saved)) {
    if (desktop || roles.some(role => name === key(role))) continue
    if (/^(STOCKLLM_|DATABASE_URL$|DEEPSEEK_API_KEY$)/.test(name)) process.env[name] ??= value
  }
  const config = desktop
    ? Object.fromEntries(roles.map(role => [key(role),saved[key(role)]]))
    : {...saved,...process.env}
  return {root,home,file,config,desktop}
}

export async function openDatabase(local: ReturnType<typeof loadLocalConfig>) {
  const {root,home,file,config,desktop} = local
  if (config.DATABASE_URL) return
  if (config.STOCKLLM_MARKET_DATABASE_URL || config.STOCKLLM_ADMIN_DATABASE_URL) throw new Error('请配置 DATABASE_URL。')
  if (config.STOCKLLM_DEV_DB && config.STOCKLLM_DEV_DB !== 'native') {
    throw new Error('容器数据库请使用 Compose 管理，连接已有实例请设置 DATABASE_URL。')
  }
  const bin = desktop ? join(root,'Library/bin') : resolve(root,config.STOCKLLM_DEV_PG_BIN ||
    (process.platform === 'win32' ? '.stockllm-dev/pg/Library/bin' : '.stockllm-dev/pg/bin'))
  if (!existsSync(bin)) throw new Error('未找到本地 PostgreSQL，请参阅 docs/deployment.md 准备数据库或配置 DATABASE_URL。')
  const port = desktop ? await privatePort() : Number(config.STOCKLLM_DEV_DB_PORT || 55432)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('数据库端口无效。')
  mkdirSync(home,{recursive:true,mode:0o700})
  const missing = roles.map(key).filter(name => !config[name])
  if (missing.length) {
    if (existsSync(join(home,'pgdata/PG_VERSION'))) throw new Error(`已有数据库缺少连接配置，请恢复 ${file}。`)
    const lines = missing.map(name => {
      config[name] = randomBytes(32).toString('hex')
      return `${name}=${config[name]}`
    })
    appendFileSync(file,`\n${lines.join('\n')}\n`,{mode:0o600})
  }

  const close = await nativeDatabase(bin,home,port,config[key('admin')]!)
  const connection = (role: Role) => {
    const url = new URL(`postgresql://stockllm_${role}@127.0.0.1:${port}/postgres`)
    url.password = config[key(role)]!
    return url
  }
  const app = connection('app')
  const market = connection('market')
  try {
    await initializeDatabase(connection('admin'),app,market)
    process.env.DATABASE_URL = app.href
    process.env.STOCKLLM_MARKET_DATABASE_URL = market.href
    return close
  } catch (error) {
    close?.()
    throw error
  }
}
