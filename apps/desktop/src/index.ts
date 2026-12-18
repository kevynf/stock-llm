import { join } from 'node:path'
import { app, BrowserWindow, PATHS, Tray, Utils } from 'electrobun/main'
import { connect, stopLocalService } from './service.ts'

const checkStartup = process.env.STOCKLLM_DESKTOP_CHECK === '1'
const token = process.env.STOCKLLM_APP_TOKEN?.trim()
delete process.env.STOCKLLM_APP_TOKEN
const lifetime = new AbortController()
let workspace: BrowserWindow | undefined
let opening = false
let keepRunning = true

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
        Utils.quit()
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
app.on('before-quit', () => {
  lifetime.abort()
  stopLocalService()
  tray?.remove()
})
app.on('close', () => {
  workspace = undefined
  if (!lifetime.signal.aborted && (!tray?.visible || !keepRunning)) Utils.quit(checkStartup ? 1 : 0)
})

function openWorkspace(origin: string) {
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
      Utils.quit(1)
    }, 25_000)
    window.webview.on('dom-ready', () => {
      clearTimeout(timeout)
      console.log(`StockLLM WebView2 已加载 ${origin}`)
      Utils.quit()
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
        const origin = await connect(checkStartup, token, lifetime.signal)
        if (!lifetime.signal.aborted) openWorkspace(origin)
        return
      } catch (error) {
        if (lifetime.signal.aborted) return
        const detail = error instanceof Error ? error.message : '请检查本机服务。'
        if (checkStartup) {
          console.error(detail)
          Utils.quit(1)
          return
        }
        const { response } = await Utils.showMessageBox({
          title: 'StockLLM', type: 'warning', message: '工作台暂时无法打开', detail,
          buttons: ['重新连接', '退出'], defaultId: 0, cancelId: 1,
        })
        if (response !== 0) {
          Utils.quit()
          return
        }
      }
    }
  } finally {
    opening = false
  }
}

await showWorkspace()
