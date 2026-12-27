import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { loadLocalConfig, openDatabase } from '@stockllm/database/local'

const root = resolve(import.meta.dirname,'../../..')
const managed = process.argv.includes('--desktop')
const development = process.argv.includes('--dev')
const desktop = managed && !development
const config = loadLocalConfig(root,desktop)
const host = desktop ? '127.0.0.1' : process.env.STOCKLLM_HOST || '127.0.0.1'
const port = desktop ? 0 : Number(process.env.STOCKLLM_PORT || 8768)
const state = desktop ? config.home : resolve(process.env.STOCKLLM_STATE_DIR || resolve(config.home,'state'))
let stopDatabase: (() => void) | void
let service: Awaited<ReturnType<typeof import('./application.js').startApplication>> | undefined
let closing = false

async function shutdown() {
  if (closing) return
  closing = true
  try {
    await service?.close()
  } finally {
    stopDatabase?.()
    if (process.connected && process.send) process.disconnect()
  }
}

async function checkPort() {
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (!desktop && !port)) throw new Error('工作台端口无效。')
  if (!port) return
  const check = createServer()
  await new Promise<void>((accept,reject) => {
    check.once('error',() => reject(new Error(`端口 ${port} 已占用，请检查 http://127.0.0.1:${port} 或设置 STOCKLLM_PORT。`)))
    check.listen({host,port},() => check.close(() => accept()))
  })
}

async function start() {
  if (managed && (!process.send || !process.env.STOCKLLM_APP_TOKEN)) throw new Error('请从 StockLLM 客户端打开工作台。')
  await checkPort()
  if (!development && !existsSync(resolve(process.env.STOCKLLM_WEB_ROOT || resolve(root,'apps/web/dist'),'index.html'))) {
    throw new Error(desktop ? '缺少工作台资源，请重新安装 StockLLM。' : '网页尚未构建，请运行 pnpm build 或使用 pnpm dev。')
  }
  process.env.STOCKLLM_STATE_DIR = state
  if (desktop) process.env.STOCKLLM_AGENT_DIR = resolve(state,'..','agent')
  process.env.STOCKLLM_SKILLS_DIR = resolve(process.env.STOCKLLM_SKILLS_DIR || resolve(root,'skills'))
  await mkdir(state,{recursive:true,mode:0o700})
  stopDatabase = await openDatabase(config)
  if (managed && !process.connected) return shutdown()
  const { startApplication } = await import('./application.js')
  service = await startApplication(host,port,root,development,desktop)
  if (managed && !process.connected) return shutdown()
  process.once('SIGTERM',shutdown)
  process.once('SIGINT',shutdown)
  if (managed) {
    process.once('disconnect',shutdown)
    process.send?.({type:'ready',origin:service.origin})
  } else {
    console.log(`StockLLM 已就绪 · ${service.origin} · Ctrl+C 停止`)
  }
}

try {
  await start()
} catch (error) {
  const detail = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) && !error.message.includes('://stockllm_')
    ? error.message : '工作台启动失败，请检查数据库连接、版本和安装文件。'
  console.error(detail)
  if (managed && process.connected) process.send?.({type:'failed',detail})
  process.exitCode = 1
  await shutdown()
}
