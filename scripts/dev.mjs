import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { port, prepareDatabase, run } from './dev-db.mjs'

const windows = process.platform === 'win32'
const python = resolve(windows ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const host = '127.0.0.1'
const config = { ...(existsSync('.env.dev') ? parseEnv(readFileSync('.env.dev', 'utf8')) : {}), ...process.env }
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(STOCKLLM_|DATABASE_URL$|PG[A-Z]|DEEPSEEK_|VITE_)|(_KEY|TOKEN|PASSWORD|SECRET)$/i.test(name)))
const select = pattern => Object.fromEntries(Object.entries(config).filter(([name]) => pattern.test(name)))

async function checkPort(name, number) {
  const socket = createServer()
  await new Promise((accept, reject) => {
    socket.once('error', () => reject(new Error(`${name} 无法监听 ${host}:${number}，请检查端口占用`)))
    socket.listen(Number(number), host, () => socket.close(accept))
  })
}

async function ready(name, url, signal) {
  const deadline = Date.now() + 45000
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    const response = await fetch(`${url}/api/v1/health`, {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
    }).catch(() => null)
    if (response?.status === 401 || response?.status === 403) throw new Error(`${name} 鉴权失败，请检查服务令牌`)
    const body = await response?.json().catch(() => null)
    if (response?.ok && body?.capabilities?.includes('agent-runs')) return
    await delay(300, undefined, { signal })
  }
  throw new Error(`${name} 在 45 秒内未就绪，请检查启动日志和连接配置`)
}

function desktopEnvironment(url) {
  return {
    ...select(/^(STOCKLLM_APP_TOKEN|STOCKLLM_DESKTOP_CHECK|HUTCH_HOME|HUTCH_ELECTROBUN_DEVKIT_ROOT|HUTCH_NO_UPDATE_CHECK|DASH_RELEASE_OFFLINE)$/),
    STOCKLLM_APP_URL: url,
  }
}

async function launch(action) {
  const managed = Boolean(process.send)
  const desktop = action === 'desktop'
  const serve = action === 'serve'
  if (desktop && config.STOCKLLM_APP_URL) {
    run(process.execPath, ['toolchain.mjs', 'dev'], { ...env, ...desktopEnvironment(config.STOCKLLM_APP_URL) }, 'apps/desktop')
    return
  }
  const web = port(config.STOCKLLM_DEV_FRONTEND_PORT, 5173)
  const app = port(config.STOCKLLM_PORT, 8768)
  const appUrl = `http://${host}:${app}`
  const webUrl = serve ? appUrl : `http://${host}:${web}`
  const packages = ['agent', 'stock-data', 'database', 'knowledge']
  if (packages.some(name => !existsSync(`apps/server/node_modules/@stockllm/${name}`)) ||
    (!serve && (!existsSync('apps/server/node_modules/tsx') || !existsSync('apps/web/node_modules/vite')))) {
    throw new Error('缺少本地开发依赖，请先运行 pnpm bootstrap')
  }
  if (serve && (!existsSync('apps/web/dist/index.html') || !existsSync('apps/server/dist/main.js') ||
    !existsSync('packages/database/dist/setup.js') || packages.some(name => !existsSync(`packages/${name}/dist/index.js`)))) {
    throw new Error('缺少应用构建产物，请先运行 pnpm build')
  }
  await Promise.all([!serve && checkPort('Vite', web), checkPort('Node', app)])
  await prepareDatabase(config, env, serve ? 'serve' : 'dev')
  const children = new Set()
  const controller = new AbortController()
  const { signal } = controller
  const interrupt = () => controller.abort()
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  if (managed) {
    process.once('disconnect', interrupt)
    if (!process.connected) interrupt()
  }

  function start(name, cwd, command, args, variables) {
    signal.throwIfAborted()
    const child = spawn(command, args, {
      cwd, env: { ...env, ...variables }, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, detached: !windows,
    })
    children.add(child)
    child.once('error', error => controller.abort(error))
    child.once('exit', (code, reason) => {
      children.delete(child)
      if (name === 'Electrobun' && code === 0) return controller.abort()
      controller.abort(new Error(`${name} 已退出（${code ?? reason}）`))
    })
  }

  try {
    start('Node', 'apps/server', process.execPath, serve ? ['dist/main.js'] : ['node_modules/tsx/dist/cli.mjs', 'watch', '--clear-screen=false',
      '--conditions=stockllm-dev', '--include', '../../packages/*/src/**/*.ts', 'src/main.ts'], {
      ...select(/^(DEEPSEEK_API_KEY$|STOCKLLM_(MODEL|EMBEDDING_|DISABLE_KEYRING|MCP_STDIO|SKILLS_DIR|WORKERS|APP_TOKEN))/),
      ...select(/^STOCKLLM_((SEARCH_)?AKTOOLS_(URL|TOKEN)|PYTHON|CACHE_BUDGET_MB|LIVE_POOL_SIZE)$/),
      STOCKLLM_HOST: host, STOCKLLM_PORT: app, STOCKLLM_APP_ORIGINS: webUrl,
      STOCKLLM_STATE_DIR: resolve(config.STOCKLLM_STATE_DIR || '.stockllm-dev/state'),
      DATABASE_URL: config.DATABASE_URL, STOCKLLM_MARKET_DATABASE_URL: config.STOCKLLM_MARKET_DATABASE_URL,
    })
    await ready('Node', appUrl, signal)
    if (!serve) {
      start('Vite', 'apps/web', process.execPath, ['node_modules/vite/bin/vite.js', '--configLoader', 'runner', '--host', host], {
        STOCKLLM_DEV_API_URL: appUrl, STOCKLLM_DEV_FRONTEND_PORT: web,
      })
      await ready('Vite', webUrl, signal)
    }
    console.log(`StockLLM 已就绪 · ${webUrl} · Ctrl+C 停止应用`)
    if (desktop) start('Electrobun', 'apps/desktop', process.execPath, ['toolchain.mjs', 'dev'], desktopEnvironment(webUrl))
    if (!signal.aborted) await new Promise(accept => signal.addEventListener('abort', accept, { once: true }))
  } finally {
    for (const child of children) {
      if (!child.pid) continue
      if (windows) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      else process.kill(-child.pid, 'SIGTERM')
    }
    if (signal.aborted && signal.reason.name !== 'AbortError') throw signal.reason
  }
}

try {
  const action = process.argv[2]
  if (action === 'plugin:install') {
    if (!existsSync(python)) run('uv', ['venv', '--python', '3.12', '.venv'])
    run('uv', ['pip', 'install', '--python', python, '-r', 'plugins/python/requirements.txt'])
  } else if (action === 'db:up' || action === 'db:down') {
    await prepareDatabase(config, env, action)
  } else {
    await launch(action)
  }
} catch (error) {
  if (error.name !== 'AbortError') {
    console.error(error.message)
    process.exitCode = 1
  }
}
