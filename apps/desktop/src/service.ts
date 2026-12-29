import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, PATHS } from 'electrobun/main'

declare const __STOCKLLM_WORKSPACE__: string | null

const host = '127.0.0.1'
const directory = join(PATHS.RESOURCES_FOLDER,'..','..')
export const workspace = existsSync(join(directory,'installed.ini'))
  ? join(process.env.LOCALAPPDATA!, 'StockLLM', 'workspace')
  : join(directory,'workspace')

type Connection = { origin: string; token?: string }
let managed: Bun.Subprocess<'ignore','ignore','ignore'> | undefined
let current: Connection | undefined

function localOrigin(address: string) {
  const url = URL.parse(address)
  if (!url || url.protocol !== 'http:' || url.hostname !== host || !url.port || url.port === '0' ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('本地工作台返回了无效地址。')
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
  const timeout = setTimeout(() => child.kill(), 30000)
  try {
    return (await child.exited) ?? 1
  } finally {
    clearTimeout(timeout)
  }
}

async function launch(signal: AbortSignal): Promise<Connection> {
  const dev = !app.isPackaged && __STOCKLLM_WORKSPACE__
  const root = dev || join(PATHS.RESOURCES_FOLDER,'app','runtime')
  const runtime = process.execPath
  const cwd = join(root,'apps','server')
  const entry = dev ? 'src/desktop.ts' : 'dist/desktop.js'
  const args = dev ? ['--conditions=stockllm-dev',entry,'--dev'] : [entry]
  const token = crypto.randomUUID()
  if (!existsSync(join(cwd,entry))) throw new Error('缺少工作台运行文件，请完整解压 StockLLM。')
  const home = dev ? join(root,'.stockllm-desktop') : workspace
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH|NODE_CHANNEL_FD|NODE_UNIQUE_ID|ELECTRON_RUN_AS_NODE|BUN_INSPECT)$/i.test(name) ||
      /^(?:DATABASE_URL|PG[A-Z]+|STOCKLLM_(?!MCP_STDIO$|(?:EXA|TAVILY)_API_KEY$|MODEL|EMBEDDING_|PYTHON|(?:SEARCH_)?AKTOOLS_|LIVE_POOL_SIZE|CACHE_BUDGET_MB))/i.test(name)) delete env[name]
  }
  const controller = AbortSignal.any([signal,AbortSignal.timeout(90000)])
  try {
    const origin = await new Promise<string>((accept,reject) => {
      const abort = () => reject(new Error('工作台启动超时，请重试。'))
      controller.throwIfAborted()
      controller.addEventListener('abort',abort,{once:true})
      const finish = () => controller.removeEventListener('abort',abort)
      managed = Bun.spawn([runtime,...args],{
        cwd,windowsHide:true,stdin:'ignore',stdout:'ignore',stderr:'ignore',serialization:'json',
        env:{ ...env, STOCKLLM_APP_TOKEN:token, STOCKLLM_HOST:host, STOCKLLM_HOME:home,
          ...(!dev && { NODE_ENV:'production',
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
  signal.throwIfAborted()
  if (managed && current && await ready(current.origin,signal)) return current
  if (managed) throw new Error('工作台仍在启动，请稍后重试。')
  return launch(signal)
}
