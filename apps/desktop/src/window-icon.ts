import { dlopen } from 'bun:ffi'
import { join } from 'node:path'
import type { BrowserWindow, Tray } from 'electrobun/main'

const splash = process.env.STOCKLLM_SPLASH_EVENT
delete process.env.STOCKLLM_SPLASH_EVENT
let dismissed = false

export function dismissSplash() {
  if (dismissed || process.platform !== 'win32' || !splash?.startsWith('Local\\StockLLM-')) return
  dismissed = true
  const kernel = dlopen('kernel32.dll', {
    OpenEventW: {args:['u32','i32','ptr'],returns:'ptr'},
    SetEvent: {args:['ptr'],returns:'i32'},
    CloseHandle: {args:['ptr'],returns:'i32'},
  })
  try {
    const event = kernel.symbols.OpenEventW(2,0,wide(splash))
    if (event) {
      kernel.symbols.SetEvent(event)
      kernel.symbols.CloseHandle(event)
    }
  } finally {
    kernel.close()
  }
}

const wide = (text: string) => Buffer.from(text + '\0', 'utf16le')

export function windowsIcons(directory: string) {
  const registry = dlopen('advapi32.dll', {
    RegGetValueW: { args: ['i64','ptr','ptr','u32','ptr','ptr','ptr'], returns: 'i32' },
  }).symbols
  const personal = wide('Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize')
  const HKEY_CURRENT_USER = -2147483647n
  const RRF_RT_REG_DWORD = 16
  function mark(setting: string) {
    const value = new Uint32Array(1)
    const size = new Uint32Array([value.byteLength])
    const result = registry.RegGetValueW(HKEY_CURRENT_USER, personal, wide(setting), RRF_RT_REG_DWORD, null, value, size)
    return join(directory, result === 0 && value[0] === 0 ? 'mark-light.ico' : 'mark-dark.ico')
  }
  const { symbols } = dlopen('user32.dll', {
    LoadImageW: { args: ['ptr', 'ptr', 'u32', 'i32', 'i32', 'u32'], returns: 'ptr' },
    GetSystemMetrics: { args: ['i32'], returns: 'i32' },
    SendMessageW: { args: ['ptr', 'u32', 'u64', 'ptr'], returns: 'i64' },
  })
  const IMAGE_ICON = 1
  const LR_LOADFROMFILE = 0x10
  const WM_SETICON = 0x80
  const SM_CXSMICON = 49
  const SM_CXICON = 11
  const cache = new Map<string, ReturnType<typeof symbols.LoadImageW>>()
  function load(path: string, metric: number) {
    const size = symbols.GetSystemMetrics(metric)
    const key = path + size
    if (!cache.has(key)) cache.set(key, symbols.LoadImageW(null, wide(path), IMAGE_ICON, size, size, LR_LOADFROMFILE))
    return cache.get(key)
  }
  const trayImage = () => mark('SystemUsesLightTheme')
  function apply(window: BrowserWindow, tray?: Tray) {
    const handle = window.ptr
    if (!handle) return
    const system = trayImage()
    if (tray && tray.image !== system) tray.setImage(system)
    const icons = [load(mark('AppsUseLightTheme'),SM_CXSMICON),load(system,SM_CXICON)]
    icons.forEach((icon,kind) => {
      if (icon) symbols.SendMessageW(handle, WM_SETICON, kind, icon)
    })
  }
  return {trayImage,apply}
}
