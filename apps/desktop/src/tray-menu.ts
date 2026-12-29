import { dlopen } from 'bun:ffi'

const commands = ['show', 'background', 'quit'] as const
const MF_CHECKED = 0x8
const MF_SEPARATOR = 0x800
const TPM_RETURNCMD = 0x100
const TPM_NONOTIFY = 0x80
const TPM_BOTTOMALIGN = 0x20
const TPM_RIGHTBUTTON = 0x2
const wide = (text: string) => Buffer.from(text + '\0', 'utf16le')

export function createTrayMenu() {
  const { symbols: win } = dlopen('user32.dll', {
    CreateWindowExW: { args: ['u32','ptr','ptr','u32','i32','i32','i32','i32','ptr','ptr','ptr','ptr'], returns: 'ptr' },
    DestroyWindow: { args: ['ptr'], returns: 'i32' },
    CreatePopupMenu: { args: [], returns: 'ptr' },
    AppendMenuW: { args: ['ptr','u32','u64','ptr'], returns: 'i32' },
    DestroyMenu: { args: ['ptr'], returns: 'i32' },
    GetCursorPos: { args: ['ptr'], returns: 'i32' },
    SetForegroundWindow: { args: ['ptr'], returns: 'i32' },
    TrackPopupMenu: { args: ['ptr','u32','i32','i32','i32','ptr','ptr'], returns: 'u32' },
  })
  return (keepRunning: boolean) => {
    const point = new Int32Array(2)
    if (!win.GetCursorPos(point)) return
    const owner = win.CreateWindowExW(0,wide('STATIC'),null,0x80000000,0,0,0,0,null,null,null,null)
    if (!owner) return
    const menu = win.CreatePopupMenu()
    try {
      if (!menu) return
      win.AppendMenuW(menu,0,1,wide('显示工作台'))
      win.AppendMenuW(menu,keepRunning ? MF_CHECKED : 0,2,wide('关闭窗口时最小化到托盘'))
      win.AppendMenuW(menu,MF_SEPARATOR,0,null)
      win.AppendMenuW(menu,0,3,wide('退出 StockLLM'))
      win.SetForegroundWindow(owner)
      const flags = TPM_RETURNCMD | TPM_NONOTIFY | TPM_BOTTOMALIGN | TPM_RIGHTBUTTON
      const id = win.TrackPopupMenu(menu,flags,point[0],point[1],0,owner,null)
      return commands[id - 1]
    } finally {
      if (menu) win.DestroyMenu(menu)
      win.DestroyWindow(owner)
    }
  }
}
