import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { root } from './root.js'
import { configureStorage, storage } from '@stockllm/database'
import { openSqlite } from '@stockllm/database/sqlite'

const lock = createServer(socket=>socket.destroy())
let service: Awaited<ReturnType<typeof import('./application.js').startApplication>> | undefined
let closing = false

async function shutdown() {
  if (closing) return
  closing = true
  try {
    await service?.close()
  } finally {
    await storage?.close()
    if (lock.listening) lock.close()
    if (process.connected) process.disconnect()
  }
}

async function start() {
  const workspace = process.env.STOCKLLM_HOME
  if (!workspace || !process.connected || !process.send || !process.env.STOCKLLM_APP_TOKEN?.trim()) {
    throw new Error('请从 StockLLM 客户端打开工作台。')
  }
  const data = join(workspace,'data')
  const agent = join(workspace,'agent')
  if (existsSync(workspace) && !existsSync(join(data,'stockllm.db')) && readdirSync(workspace).length) {
    throw new Error('工作区已有其他数据，请使用独立的空目录。')
  }
  if (['pgdata','state','database.env','data/pgdata','data/database.env'].some(name=>existsSync(join(workspace,name)))) {
    throw new Error('检测到旧工作区，请将便携版解压到新目录。')
  }
  mkdirSync(workspace,{recursive:true,mode:0o700})
  const key = createHash('sha256').update(realpathSync(workspace).toLowerCase()).digest('hex')
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\stockllm-'+key : join(workspace,'.stockllm.sock')
  await new Promise<void>((accept,reject)=>{
    lock.once('error',()=>reject(new Error('工作区已打开或无法锁定，请从托盘打开现有工作台。')))
    lock.listen(pipe,accept)
  })
  process.env.STOCKLLM_STATE_DIR = data
  process.env.STOCKLLM_AGENT_DIR = agent
  process.env.STOCKLLM_SKILLS_DIR = join(root,'skills')
  mkdirSync(data,{recursive:true,mode:0o700})
  configureStorage(await openSqlite(data))
  mkdirSync(join(agent,'skills'),{recursive:true,mode:0o700})
  if (!process.connected) return shutdown()
  const {startApplication} = await import('./application.js')
  service = await startApplication('127.0.0.1',0,root,process.argv.includes('--dev'),true)
  if (!process.connected) return shutdown()
  process.once('disconnect',shutdown)
  process.once('SIGTERM',shutdown)
  process.once('SIGINT',shutdown)
  process.send({type:'ready',origin:service.origin})
}

try {
  await start()
} catch (error) {
  const detail = error instanceof Error && /^[\u3400-\u9fff]/.test(error.message)
    ? error.message : '桌面工作台启动失败，请检查目录权限、数据库和程序文件。'
  if (process.connected) process.send?.({type:'failed',detail})
  process.exitCode = 1
  await shutdown()
}
