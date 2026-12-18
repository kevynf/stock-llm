import { queryOptions, type QueryClient } from '@tanstack/react-query'
import type { Automation, Thread } from '@stockllm/contracts'
import { request } from '@/api'

export const threadsQuery = queryOptions({
  queryKey: ['threads'],
  queryFn: ({ signal }) => request<Thread[]>('/api/v1/threads', { signal }),
})

export const automationsQuery = queryOptions({
  queryKey: ['automations'],
  queryFn: ({ signal }) => request<Automation[]>('/api/v1/automations', { signal }),
})

export function refreshAutomation(client: QueryClient, task: Pick<Automation, 'id' | 'chat_id'>) {
  return Promise.all([
    client.invalidateQueries(automationsQuery),
    client.invalidateQueries(threadsQuery),
    client.invalidateQueries({ queryKey: ['thread', task.chat_id] }),
    client.invalidateQueries({ queryKey: ['automation-runs', task.id] }),
    client.invalidateQueries({ queryKey: ['diagnostics'] }),
  ])
}

export type Notification = { run_id: string; chat_id: string; title: string; created_at: string }

export const notificationsQuery = queryOptions({
  queryKey: ['notifications'],
  queryFn: ({ signal }) => request<Notification[]>('/api/v1/notifications', { signal }),
})

export async function markResultRead(client: QueryClient, runId: string) {
  try {
    await request<void>(`/api/v1/notifications/${encodeURIComponent(runId)}/read`, { method: 'POST', body: '{}' })
    await client.cancelQueries(notificationsQuery)
    client.setQueryData(notificationsQuery.queryKey, items => items?.filter(item => item.run_id !== runId))
  } catch {
    await client.invalidateQueries(notificationsQuery)
  }
}
