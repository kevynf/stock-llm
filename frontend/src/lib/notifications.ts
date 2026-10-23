/**
 * Desktop notification helpers.
 *
 * Notifications only exist in the Tauri runtime, so every helper degrades to a
 * no-op when the app runs in a plain browser during development. Permission is
 * requested lazily on first use rather than at startup, so a user who never
 * finishes a long research run is never asked to approve anything.
 */

type NotifyPayload = {
  title: string
  body: string
}

let permissionRequested = false

function isDesktop() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

async function ensurePermission(): Promise<boolean> {
  if (!isDesktop()) return false
  try {
    const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification')
    if (await isPermissionGranted()) return true
    if (permissionRequested) return false
    permissionRequested = true
    return (await requestPermission()) === 'granted'
  } catch {
    return false
  }
}

async function notify({ title, body }: NotifyPayload): Promise<void> {
  if (!(await ensurePermission())) return
  try {
    const { sendNotification } = await import('@tauri-apps/plugin-notification')
    sendNotification({ title, body })
  } catch {
    // A failed notification must never interrupt the research flow.
  }
}

/** Announce a finished research run, including the candidate count. */
export function notifyResearchComplete(candidateCount: number, preferred?: string) {
  return notify({
    title: '研究已完成',
    body: preferred
      ? `${candidateCount} 只候选股票，首选 ${preferred}。点击查看结果。`
      : `${candidateCount} 只候选股票已生成，点击查看结果。`,
  })
}

/** Announce a failed research run with the reason the backend reported. */
export function notifyResearchFailed(reason: string) {
  return notify({
    title: '研究未完成',
    body: reason.length > 120 ? `${reason.slice(0, 120)}…` : reason,
  })
}

/** Focus the window when the user clicks a notification is not supported by
 * the plugin, so the notification body instead points at the app. */
export function notifyUpdateAvailable(version: string) {
  return notify({
    title: 'StockLLM 有新版本',
    body: `版本 ${version} 已发布，可在设置中查看更新日志。`,
  })
}
