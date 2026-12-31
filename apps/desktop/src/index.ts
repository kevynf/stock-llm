import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Electrobun, { app, BrowserWindow, PATHS, Tray, Utils, type ElectrobunEvent } from 'electrobun/main'
import { connect, stopLocalService, workspace as workspaceDir } from './service.ts'
import { dismissSplash, windowsIcons } from './window-icon.ts'
import { createTrayMenu } from './tray-menu.ts'

declare const __STOCKLLM_WORKSPACE__: string | null
const iconDirectory = __STOCKLLM_WORKSPACE__
  ? join(__STOCKLLM_WORKSPACE__, 'apps/desktop')
  : join(PATHS.RESOURCES_FOLDER, 'app')
const icons = process.platform === 'win32' ? windowsIcons(iconDirectory) : undefined
const checkStartup = process.env.STOCKLLM_DESKTOP_CHECK === '1'
const started = performance.now()
const startedAt = Date.now()
const timings: Record<string,number> = {}
function mark(stage: string) {
  if (checkStartup) timings[stage] = Math.round(performance.now() - started)
}

const lifetime = new AbortController()
let workspace: BrowserWindow | undefined
let pageReady = false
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

function createTray(image: string) {
  const tray = new Tray({ title: 'StockLLM', image, template: false })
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

const tray = !checkStartup && icons ? createTray(icons.trayImage()) : undefined
Electrobun.events.on('will-close', (event: ElectrobunEvent<{id:number}, {allow:boolean}>) => {
  if (lifetime.signal.aborted || !pageReady || !keepRunning || !tray?.visible || workspace?.id !== event.data.id) return
  event.response = {allow:false}
  workspace.hide()
})
app.on('focus', () => {
  if (workspace) icons?.apply(workspace, tray)
})
Electrobun.events.on('before-quit', (event: ElectrobunEvent<unknown, {allow:boolean}>) => {
  if (stopped) return
  event.response = {allow:false}
  if (lifetime.signal.aborted) return
  lifetime.abort()
  dismissSplash()
  workspace?.close()
  void stopLocalService().catch(() => 1).then(code => {
    tray?.remove()
    stopped = true
    Utils.quit(exitCode || code || 0)
  })
})
Electrobun.events.on('close', (event: ElectrobunEvent<{id:number}, unknown>) => {
  if (workspace?.id !== event.data.id) return
  workspace = undefined
  pageReady = false
  if (!lifetime.signal.aborted) quit(checkStartup ? 1 : 0)
})

function openWorkspace(origin: string, token: string) {
  const window = new BrowserWindow({
    title: 'StockLLM',
    frame: { width: 1280, height: 820 },
    hidden: true,
    activate: false,
    renderer: 'native',
    sandbox: true,
    allowedProtocols: { appData: false, views: false },
    url: `${origin}/`,
    navigationRules: JSON.stringify(['^*', `${origin}/*`]),
    preload: `if (window === window.top && location.origin === ${JSON.stringify(origin)}) window.__STOCKLLM_TOKEN__ = ${JSON.stringify(token)}`,
  })
  workspace = window
  mark('window')
  const view = window.webview
  async function onTimeout() {
    if (workspace !== window || lifetime.signal.aborted) return
    if (checkStartup) return failStartup('WebView2 未能验证工作台和 API')
    if (pageReady) return
    const { response } = await Utils.showMessageBox({
      title: 'StockLLM', type: 'warning', message: '工作台仍在启动',
      detail: 'WebView2 尚未完成加载。可以继续等待，或退出后重新打开。',
      buttons: ['继续等待', '退出'], defaultId: 0, cancelId: 0,
    })
    if (response === 1) quit()
    else if (!pageReady && !lifetime.signal.aborted) timeout = setTimeout(onTimeout, 60_000)
  }
  let timeout = setTimeout(onTimeout, 60_000)
  const reveal = () => {
    if (workspace !== window || lifetime.signal.aborted) return
    mark('page')
    pageReady = true
    if (!checkStartup) {
      clearTimeout(timeout)
      window.showInactive()
    }
    dismissSplash()
  }
  Electrobun.events.once(`dom-ready-${view.id}`, reveal)
  Electrobun.events.once(`close-${window.id}`, () => {
    clearTimeout(timeout)
    Electrobun.events.off(`dom-ready-${view.id}`, reveal)
  })
  if (checkStartup) {
    Electrobun.events.once(`will-navigate-${view.id}`, () => mark('navigation'))
    let verified = false
    const marker = crypto.randomUUID()
    view.on('did-navigate-in-page', event => {
      const { detail } = (event as { data: { detail: string } }).data
      const prefix = `${origin}/#${marker}:`
      if (verified || typeof detail !== 'string' || !detail.startsWith(prefix)) return
      const values = detail.slice(prefix.length).split(',').map(Number)
      if (values.length !== 5 || !values.every(Number.isSafeInteger)) return
      const [navigationStart, response, interactive, load, elapsed] = values
      Object.assign(timings, { navigationStart, response, interactive, load, afterLoad: elapsed - load })
      verified = true
      mark('workspace')
      if (process.env.STOCKLLM_CHECK_VERSION) {
        writeFileSync(join(workspaceDir,'startup.json'),JSON.stringify(timings))
        writeFileSync(join(workspaceDir,'startup.ok'),process.env.STOCKLLM_CHECK_VERSION)
      }
      clearTimeout(timeout)
      console.log('StockLLM WebView2 and API ready')
      quit()
    })
    view.on('dom-ready', () => {
      view.executeJavascript(`(async () => {
        if (location.origin !== ${JSON.stringify(origin)}) return
        const health = await fetch('/api/v1/health').then(r => r.json())
        const expected = ${JSON.stringify(process.env.STOCKLLM_CHECK_VERSION || '')}
        if (health.status !== 'ok' || health.protocol_version !== 1 || (expected && health.version !== expected)) return
        const threads = await fetch('/api/v1/threads', {headers:{'X-StockLLM-Token':${JSON.stringify(token)}}})
        if (!threads.ok) return
        for (let i = 0; i < 100; i++) {
          if (document.querySelector('#root #research-question')?.getBoundingClientRect().width > 0) {
            const nav = performance.getEntriesByType('navigation')[0]
            location.hash = ${JSON.stringify(marker)} + ':' +
              [performance.timeOrigin - ${startedAt}, nav.responseEnd, nav.domInteractive, nav.loadEventEnd, performance.now()].map(Math.round).join(',')
            return
          }
          await new Promise(resolve => setTimeout(resolve, 150))
        }
      })()`)
    })
  }
  icons?.apply(window, tray)
  mark('icons')
}

async function showWorkspace() {
  if (lifetime.signal.aborted) return
  if (workspace) {
    if (!pageReady) return
    if (workspace.isMinimized()) workspace.unminimize()
    workspace.show()
    return
  }
  if (opening) return
  opening = true
  try {
    while (!lifetime.signal.aborted) {
      try {
        const {origin, token} = await connect(lifetime.signal)
        mark('service')
        if (!lifetime.signal.aborted) openWorkspace(origin, token)
        return
      } catch (error) {
        if (lifetime.signal.aborted) return
        dismissSplash()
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
