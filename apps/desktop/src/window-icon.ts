import { dlopen } from 'bun:ffi'
import type { BrowserWindow } from 'electrobun/main'

function loadIcons(path: string) {
  const { symbols } = dlopen('user32.dll', {
    LoadImageW: { args: ['ptr', 'ptr', 'u32', 'i32', 'i32', 'u32'], returns: 'ptr' },
    GetSystemMetrics: { args: ['i32'], returns: 'i32' },
    SendMessageW: { args: ['ptr', 'u32', 'u64', 'ptr'], returns: 'i64' },
  })
  const file = Buffer.from(path + '\0', 'utf16le')
  const IMAGE_ICON = 1
  const LR_LOADFROMFILE = 0x10
  const WM_SETICON = 0x80
  const SM_CXSMICON = 49
  const SM_CXICON = 11
  const icons = [SM_CXSMICON, SM_CXICON].map(metric => {
    const size = symbols.GetSystemMetrics(metric)
    return symbols.LoadImageW(null, file, IMAGE_ICON, size, size, LR_LOADFROMFILE)
  })
  return (window: BrowserWindow) => {
    const handle = window.ptr
    if (!handle) return
    icons.forEach((icon, kind) => {
      if (icon) symbols.SendMessageW(handle, WM_SETICON, kind, icon)
    })
  }
}

let applyIcons: ReturnType<typeof loadIcons> | undefined

export function setWindowIcon(window: BrowserWindow, path: string) {
  if (process.platform !== 'win32') return
  applyIcons ??= loadIcons(path)
  applyIcons(window)
}
