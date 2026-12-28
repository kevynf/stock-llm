import type { Connection, Storage } from '@stockllm/contracts/storage'
import type { automations, runs, threads, preferences } from './schema.js'

export type Job = typeof runs.$inferSelect
export type AutomationRow = typeof automations.$inferSelect
export type ThreadRow = typeof threads.$inferSelect
export type PreferenceRow = typeof preferences.$inferSelect

export type { Connection, Storage }
export type Tx = Connection
export type WorkspaceStorage = Storage & { market?: Storage }
export let storage: WorkspaceStorage

export function configureStorage(store: WorkspaceStorage) {
  if (storage) throw new Error('存储已初始化')
  storage = store
}

const jsonFields = new Set(['input','blocks','usage','cursor','spec','tiles','payload','disclosure_snapshot','config'])
export function decodeRow<T extends object>(row:T):T {
  return Object.fromEntries(Object.entries(row).map(([key,value]) => {
    if (value instanceof Date) return [key,value.toISOString()]
    if (typeof value === 'string' && jsonFields.has(key)) return [key,JSON.parse(value)]
    if (typeof value === 'number' && (key === 'enabled' || key === 'trial')) return [key,Boolean(value)]
    return [key,value]
  })) as T
}
