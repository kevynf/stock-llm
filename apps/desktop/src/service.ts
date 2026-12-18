import { existsSync, realpathSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electrobun/main'

declare const __STOCKLLM_WORKSPACE__: { root: string, node: string } | null

const host = '127.0.0.1'
const port = 8768
const configuredUrl = process.env.STOCKLLM_APP_URL
let managed: Bun.Subprocess<'ignore', 'ignore', 'ignore'> | undefined

function applicationOrigin() {
  const url = URL.parse(configuredUrl ?? `http://${host}:${port}`)
  if (!url || url.protocol !== 'http:' || url.hostname !== host || !url.port || url.port === '0' ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('请将 STOCKLLM_APP_URL 设为 http://127.0.0.1:端口')
  }
  return url.origin
}

async function ready(origin: string, signal: AbortSignal) {
  const response = await fetch(`${origin}/api/v1/health`, {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  }).catch(() => null)
  if (!response) return false
  const health = await response.json().catch(() => null) as { capabilities?: unknown, protocol_version?: number } | null
  if (!response.ok || health?.protocol_version !== 1 ||
    !Array.isArray(health.capabilities) || !health.capabilities.includes('agent-runs')) {
    throw new Error(`${origin} 未通过 StockLLM 协议检查，请核对服务版本和端口。`)
  }
  return true
}

function connectionRefused() {
  return new Promise<boolean>(resolve => {
    const socket = createConnection({ host, port })
    function finish(refused: boolean) {
      socket.destroy()
      resolve(refused)
    }
    socket.once('connect', () => finish(false))
    socket.once('error', error => finish((error as NodeJS.ErrnoException).code === 'ECONNREFUSED'))
    socket.setTimeout(3000, () => finish(false))
  })
}

function localWorkspace() {
  if (process.platform !== 'win32' || app.isPackaged) return
  if (typeof __STOCKLLM_WORKSPACE__ === 'undefined' || !__STOCKLLM_WORKSPACE__) return
  const { root, node } = __STOCKLLM_WORKSPACE__
  const entry = join(root, 'apps/desktop/build', `dev-win-${process.arch}`, 'StockLLM-dev/Resources/app/bun/index.js')
  const script = join(root, 'scripts/dev.mjs')
  try {
    if (realpathSync(import.meta.filename) !== entry || realpathSync(script) !== script || realpathSync(node) !== node) return
  } catch {
    return
  }
  const postgres = join(root, '.stockllm-dev/pg/Library/bin')
  if (!existsSync(join(postgres, 'pg_ctl.exe')) || !existsSync(join(root, '.stockllm-dev/pgdata/PG_VERSION')) ||
    !existsSync(join(root, 'apps/server/dist/main.js')) ||
    !existsSync(join(root, 'apps/web/dist/index.html'))) {
    throw new Error('请在项目中准备本地 PostgreSQL 并完成服务与网页构建，或先启动已有工作台服务。')
  }
  return { root, node, script, postgres }
}

export function stopLocalService() {
  const child = managed
  if (!child) return
  managed = undefined
  try {
    child.disconnect()
  } catch {
    console.warn('本地服务的控制管道已关闭')
  }
}

export async function connect(checkStartup: boolean, token: string | undefined, signal: AbortSignal) {
  const origin = applicationOrigin()
  if (await ready(origin, signal)) return origin
  signal.throwIfAborted()
  if (checkStartup || configuredUrl !== undefined || managed) {
    throw new Error(`请确认 StockLLM 应用服务已在 ${origin} 启动。`)
  }
  const workspace = localWorkspace()
  if (!workspace) {
    throw new Error(`请先启动 ${origin} 上的 StockLLM 应用服务，或设置 STOCKLLM_APP_URL 指向已运行的本机服务后重启客户端。`)
  }
  if (!await connectionRefused()) {
    throw new Error(`无法确认 ${origin} 的端口空闲，请检查正在运行的服务后重试。`)
  }
  signal.throwIfAborted()
  const { root, node, script, postgres } = workspace
  try {
    managed = Bun.spawn([node, script, 'serve'], {
      cwd: root, windowsHide: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',
      serialization: 'json', ipc() {},
      env: {
        ...process.env, NODE_ENV: 'production', NODE_OPTIONS: undefined, NODE_PATH: undefined,
        STOCKLLM_PORT: String(port), STOCKLLM_DEV_DB: 'native', STOCKLLM_DEV_PG_BIN: postgres,
        ...(token ? { STOCKLLM_APP_TOKEN: token } : {}),
      },
      onExit(child) {
        if (managed === child) managed = undefined
      },
    })
  } catch {
    throw new Error('无法启动本地 Node.js，请检查项目环境或手动启动工作台服务。')
  }
  try {
    const deadline = Date.now() + 100_000
    do {
      await delay(500, undefined, { signal })
      if (await ready(origin, signal)) return origin
    } while (managed && Date.now() < deadline)
    throw new Error('本地服务未能就绪。请在项目根目录运行 node scripts/dev.mjs serve 查看原因，再重新连接。')
  } catch (error) {
    stopLocalService()
    throw error
  }
}
