import { accessSync, constants, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, PATHS } from 'electrobun/main'

declare const __STOCKLLM_WORKSPACE__: string | null

const host = '127.0.0.1'
const workspace = join(PATHS.RESOURCES_FOLDER,'..','..','workspace')

function prepareWorkspace() {
  const data = join(workspace,'data')
  const agent = join(workspace,'agent')
  const state = join(workspace,'state')
  if (existsSync(join(workspace,'pgdata','postmaster.pid'))) {
    throw new Error('请先从托盘彻底退出旧版工作台，确认数据库停止后再升级。')
  }
  const moves = [
    [join(state,'skills'),join(agent,'skills')],
    [join(state,'pi'),join(agent,'pi')],
    [join(state,'sessions'),join(data,'sessions')],
    [join(state,'documents'),join(data,'documents')],
    ...['database.env','postgres.log','pgdata'].map(name => [join(workspace,name),join(data,name)]),
  ].filter(([from]) => existsSync(from))
  if (moves.some(([,to]) => existsSync(to)) || (moves.length && existsSync(join(data,'pgdata')))) {
    throw new Error('workspace 同时包含新旧数据，请分开保存后重试。')
  }
  try {
    for (const dir of [data,agent]) {
      mkdirSync(dir,{recursive:true})
      accessSync(dir,constants.W_OK)
    }
    for (const [from,to] of moves) renameSync(from,to)
    if (existsSync(state) && !readdirSync(state).length) rmdirSync(state)
    mkdirSync(join(agent,'skills'),{recursive:true})
  } catch {
    throw new Error('无法整理 workspace，请检查目录权限及文件占用后重试。')
  }
  return data
}
const configuredUrl = process.env.STOCKLLM_APP_URL
const configuredToken = process.env.STOCKLLM_APP_TOKEN?.trim()
delete process.env.STOCKLLM_APP_TOKEN

type Connection = { origin: string; token?: string }
let managed: Bun.Subprocess<'ignore','ignore','ignore'> | undefined
let current: Connection | undefined

function localOrigin(address: string) {
  const url = URL.parse(address)
  if (!url || url.protocol !== 'http:' || url.hostname !== host || !url.port || url.port === '0' ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('请将 STOCKLLM_APP_URL 设为 http://127.0.0.1:端口')
  }
  return url.origin
}

async function ready(origin: string, signal: AbortSignal) {
  const response = await fetch(`${origin}/api/v1/health`, {
    redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]),
  }).catch(() => null)
  if (!response) return false
  const health = await response.json().catch(() => null) as {capabilities?:unknown;protocol_version?:number} | null
  if (!response.ok || health?.protocol_version !== 1 ||
    !Array.isArray(health.capabilities) || !health.capabilities.includes('agent-runs')) {
    throw new Error(`${origin} 未通过 StockLLM 协议检查，请核对服务版本和端口。`)
  }
  return true
}

export async function stopLocalService() {
  const child = managed
  current = undefined
  managed = undefined
  if (!child) return
  try {
    child.disconnect()
  } catch {
    console.warn('本地服务的控制管道已关闭')
  }
  return Promise.race([child.exited, Bun.sleep(30000).then(() => 1)])
}

async function launch(signal: AbortSignal): Promise<Connection> {
  const dev = !app.isPackaged && __STOCKLLM_WORKSPACE__
  const root = dev || join(PATHS.RESOURCES_FOLDER,'app','runtime')
  const runtime = dev ? Bun.which('node') : process.execPath
  const cwd = join(root,'apps','server')
  const args = dev ? ['--import','tsx','--conditions=stockllm-dev','src/main.ts','--dev'] : ['dist/main.js']
  const token = crypto.randomUUID()
  if (!runtime || !existsSync(runtime) || !existsSync(join(cwd,dev ? 'src/main.ts' : 'dist/main.js'))) {
    throw new Error(dev ? '缺少本地工作台依赖，请运行 pnpm bootstrap。' : '缺少工作台运行文件，请完整解压 StockLLM。')
  }
  const home = dev ? undefined : prepareWorkspace()
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH|NODE_CHANNEL_FD|NODE_UNIQUE_ID|ELECTRON_RUN_AS_NODE|BUN_INSPECT)$/i.test(name) ||
      (!dev && /^(?:DATABASE_URL|PG[A-Z]+|STOCKLLM_(?!MODEL|EMBEDDING_|PYTHON|(?:SEARCH_)?AKTOOLS_|LIVE_POOL_SIZE|CACHE_BUDGET_MB))/i.test(name))) delete env[name]
  }
  const controller = AbortSignal.any([signal,AbortSignal.timeout(90000)])
  try {
    const origin = await new Promise<string>((accept,reject) => {
      const abort = () => reject(new Error('工作台启动超时，请重试。'))
      controller.throwIfAborted()
      controller.addEventListener('abort',abort,{once:true})
      const finish = () => controller.removeEventListener('abort',abort)
      managed = Bun.spawn([runtime,...args,'--desktop'],{
        cwd,windowsHide:true,stdin:'ignore',stdout:'ignore',stderr:'ignore',serialization:'json',
        env:{ ...env, STOCKLLM_APP_TOKEN:token, STOCKLLM_HOST:host,
          ...(!dev && { NODE_ENV:'production', STOCKLLM_HOME:home,
            STOCKLLM_PYTHON:env.STOCKLLM_PYTHON || join(root,'python.exe') }) },
        ipc(message) {
          if (!message || typeof message !== 'object') return
          if (message.type === 'ready' && typeof message.origin === 'string') {
            finish()
            accept(message.origin)
          } else if (message.type === 'failed' && typeof message.detail === 'string') {
            finish()
            reject(new Error(message.detail))
          }
        },
        onExit(child) {
          finish()
          if (managed === child) { managed = undefined; current = undefined }
          reject(new Error('本地服务已退出，请检查程序和数据目录后重试。'))
        },
      })
    })
    current = {origin:localOrigin(origin),token}
    return current
  } catch (error) {
    await stopLocalService()
    throw error
  }
}

export async function connect(signal: AbortSignal) {
  if (configuredUrl || !app.isPackaged) {
    const origin = localOrigin(configuredUrl || `http://${host}:${process.env.STOCKLLM_PORT || 8768}`)
    if (await ready(origin,signal)) return current ?? {origin,token:configuredToken}
    if (configuredUrl) throw new Error(`无法连接指定的 StockLLM 服务 ${origin}，请核对服务地址。`)
  }
  signal.throwIfAborted()
  if (managed && current && await ready(current.origin,signal)) return current
  if (managed) throw new Error('工作台仍在启动，请稍后重试。')
  return launch(signal)
}
