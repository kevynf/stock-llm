import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { root } from './root.js'
import { configureStorage, storage } from '@stockllm/database'
import { openPostgres } from '@stockllm/database/postgres'

const development = process.argv.includes('--dev')
const local = development ? await import('@stockllm/database/local') : undefined
const config = local?.loadLocalConfig(root)
const host = process.env.STOCKLLM_HOST || '127.0.0.1'
const port = Number(process.env.STOCKLLM_PORT || 8768)
const state = resolve(process.env.STOCKLLM_STATE_DIR || (config ? resolve(config.home,'state') : resolve(root,'.stockllm-state')))
let stopDatabase: (() => void) | void
let service: Awaited<ReturnType<typeof import('./application.js').startApplication>> | undefined
let closing = false

async function shutdown() {
  if (closing) return
  closing = true
  try {
    await service?.close()
  } finally {
    try { await storage?.close() } finally { stopDatabase?.() }
  }
}

async function checkPort() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('工作台端口无效。')
  const check = createServer()
  await new Promise<void>((accept,reject) => {
    check.once('error',() => reject(new Error(`端口 ${port} 已占用，请检查 http://127.0.0.1:${port} 或设置 STOCKLLM_PORT。`)))
    check.listen({host,port},() => check.close(() => accept()))
  })
}

async function start() {
  if (!development && !process.env.DATABASE_URL) throw new Error('服务端部署需要 DATABASE_URL，请先初始化 PostgreSQL。')
  await checkPort()
  if (!development && !existsSync(resolve(process.env.STOCKLLM_WEB_ROOT || resolve(root,'apps/web/dist'),'index.html'))) {
    throw new Error('网页尚未构建，请运行 pnpm build 或使用 pnpm dev。')
  }
  process.env.STOCKLLM_STATE_DIR = state
  process.env.STOCKLLM_SKILLS_DIR = resolve(process.env.STOCKLLM_SKILLS_DIR || resolve(root,'skills'))
  await mkdir(state,{recursive:true,mode:0o700})
  if (local && config) stopDatabase = await local.openDatabase(config)
  configureStorage(openPostgres())
  const { startApplication } = await import('./application.js')
  service = await startApplication(host,port,root,development)
  process.once('SIGTERM',shutdown)
  process.once('SIGINT',shutdown)
  console.log(`StockLLM 已就绪 · ${service.origin} · Ctrl+C 停止`)
}

try {
  await start()
} catch (error) {
  const detail = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) && !error.message.includes('://stockllm_')
    ? error.message : '工作台启动失败，请检查数据库连接、版本和安装文件。'
  console.error(detail)
  process.exitCode = 1
  await shutdown()
}
