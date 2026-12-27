import { join } from 'node:path'
import Electrobun, { app, BrowserWindow, PATHS, Tray, Utils, type ElectrobunEvent } from 'electrobun/main'
import { connect, stopLocalService } from './service.ts'

const checkStartup = process.env.STOCKLLM_DESKTOP_CHECK === '1'
const lifetime = new AbortController()
let workspace: BrowserWindow | undefined
let opening = false
let keepRunning = true
let exitCode = 0
let stopped = false

function quit(code = 0) {
  if (lifetime.signal.aborted) return
  exitCode = code
  Utils.quit(code)
}

function createTray() {
  const tray = new Tray({ title: 'StockLLM', image: join(PATHS.RESOURCES_FOLDER, 'app.ico'), template: false })
  if (!tray.visible) return
  function updateMenu() {
    tray.setMenu([
      { type: 'normal', label: '显示工作台', action: 'show' },
      { type: 'normal', label: '关闭窗口后保留后台', action: 'background', checked: keepRunning },
      { type: 'divider' },
      { type: 'normal', label: '彻底退出', action: 'quit' },
    ])
  }
  try {
    updateMenu()
    tray.on('tray-clicked', event => {
      const { action } = (event as { data: { action: string } }).data
      if (action === 'quit') {
        quit()
      } else if (action === 'background') {
        keepRunning = !keepRunning
        updateMenu()
      } else {
        void showWorkspace()
      }
    })
    return tray
  } catch {
    tray.remove()
  }
}

const tray = !checkStartup && process.platform === 'win32' ? createTray() : undefined
Electrobun.events.on('before-quit', (event: ElectrobunEvent<unknown, {allow:boolean}>) => {
  if (stopped) return
  event.response = {allow:false}
  if (lifetime.signal.aborted) return
  lifetime.abort()
  tray?.remove()
  void stopLocalService().then(code => {
    stopped = true
    Utils.quit(exitCode || code || 0)
  })
})
app.on('close', () => {
  workspace = undefined
  if (!tray?.visible || !keepRunning) quit(checkStartup ? 1 : 0)
})

function openWorkspace(origin: string, token?: string) {
  const window = new BrowserWindow({
    title: 'StockLLM',
    url: `${origin}/`,
    frame: { width: 1280, height: 820 },
    hidden: checkStartup,
    activate: !checkStartup,
    renderer: 'native',
    sandbox: true,
    allowedProtocols: { appData: false, views: false },
    navigationRules: JSON.stringify(['^*', `${origin}/*`]),
    preload: token ? `if (window === window.top && location.origin === ${JSON.stringify(origin)}) window.__STOCKLLM_TOKEN__ = ${JSON.stringify(token)}` : null,
  })
  workspace = window
  if (checkStartup) {
    const timeout = setTimeout(() => {
      console.error('WebView2 加载工作台超时')
      quit(1)
    }, 25_000)
    window.webview.on('dom-ready', () => {
      clearTimeout(timeout)
      console.log(`StockLLM WebView2 已加载 ${origin}`)
      quit()
    })
  }
}

async function showWorkspace() {
  if (lifetime.signal.aborted || opening) return
  if (workspace) {
    if (workspace.isMinimized()) workspace.unminimize()
    workspace.show()
    return
  }
  opening = true
  try {
    while (!lifetime.signal.aborted) {
      try {
        const {origin, token} = await connect(lifetime.signal)
        if (!lifetime.signal.aborted) openWorkspace(origin, token)
        return
      } catch (error) {
        if (lifetime.signal.aborted) return
        const detail = error instanceof Error ? error.message : '请检查本机服务。'
        if (checkStartup) {
          console.error(detail)
          quit(1)
          return
        }
        const { response } = await Utils.showMessageBox({
          title: 'StockLLM', type: 'warning', message: '工作台暂时无法打开', detail,
          buttons: ['重新连接', '退出'], defaultId: 0, cancelId: 1,
        })
        if (response !== 0) {
          quit()
          return
        }
      }
    }
  } finally {
    opening = false
  }
}

await showWorkspace()
