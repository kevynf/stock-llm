import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Electrobun, { app, BrowserWindow, PATHS, Tray, Utils, type ElectrobunEvent } from 'electrobun/main'
import { connect, stopLocalService, workspace as workspaceDir } from './service.ts'
import { setWindowIcon } from './window-icon.ts'
import { createTrayMenu } from './tray-menu.ts'

declare const __STOCKLLM_WORKSPACE__: string | null
const iconPath = __STOCKLLM_WORKSPACE__
  ? join(__STOCKLLM_WORKSPACE__, 'apps/desktop/icon.ico')
  : join(PATHS.RESOURCES_FOLDER, 'app.ico')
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

function failStartup(detail: string) {
  console.error(detail)
  try {
    writeFileSync(join(PATHS.RESOURCES_FOLDER,'..','bin','startup-error.txt'),detail)
  } finally {
    quit(1)
  }
}

function createTray() {
  const tray = new Tray({ title: 'StockLLM', image: iconPath, template: false })
  if (!tray.visible) return
  try {
    const showMenu = createTrayMenu()
    tray.on('tray-clicked', () => {
      if (lifetime.signal.aborted) return
      const action = showMenu(keepRunning)
      if (action === 'quit') {
        quit()
      } else if (action === 'background') {
        keepRunning = !keepRunning
      } else if (action === 'show') {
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
  void stopLocalService().catch(() => 1).then(code => {
    tray?.remove()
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
  setWindowIcon(window, iconPath)
  if (checkStartup) {
    let verified = false
    const marker = crypto.randomUUID()
    const timeout = setTimeout(() => {
      failStartup('WebView2 未能验证工作台和 API')
    }, 60_000)
    window.webview.on('did-navigate-in-page', event => {
      const { detail } = (event as { data: { detail: string } }).data
      if (verified || detail !== `${origin}/#${marker}`) return
      verified = true
      if (process.env.STOCKLLM_CHECK_VERSION) {
        writeFileSync(join(workspaceDir,'startup.ok'),process.env.STOCKLLM_CHECK_VERSION)
      }
      clearTimeout(timeout)
      console.log('StockLLM WebView2 and API ready')
      quit()
    })
    window.webview.on('dom-ready', () => {
      window.webview.executeJavascript(`(async () => {
        if (location.origin !== ${JSON.stringify(origin)}) return
        const health = await fetch('/api/v1/health').then(r => r.json())
        const expected = ${JSON.stringify(process.env.STOCKLLM_CHECK_VERSION || '')}
        if (health.status !== 'ok' || health.protocol_version !== 1 || (expected && health.version !== expected)) return
        for (let i = 0; i < 100; i++) {
          if (document.querySelector('#root #research-question')?.getBoundingClientRect().width > 0) {
            location.hash = ${JSON.stringify(marker)}
            return
          }
          await new Promise(resolve => setTimeout(resolve, 150))
        }
      })()`)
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
          failStartup(detail)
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
