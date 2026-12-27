import { useEffect, useState } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Run, RunEvent, RunIssue, RunStatus, Thread } from '@stockllm/contracts'
import { eventUrl, request } from '@/api'

export type Conversation = Thread & { runs: Run[] }

const statusLabel: Record<RunStatus | RunIssue, string> = {
  queued: '排队中', running: '研究中', waiting: '待确认',
  complete: '已完成', failed: '执行失败', cancelled: '已停止',
  partial: '资料不完整', no_disclosures: '无新公告',
}

export function runLabel({status,issue}: Pick<Run, 'status' | 'issue'>) {
  return statusLabel[status === 'complete' && issue ? issue : status]
}

export function isActive(run: Run) {
  return run.status === 'queued' || run.status === 'running'
}

function newerRun(current: Run | undefined, incoming: Run) {
  if (!current) return incoming
  if (current.sequence > incoming.sequence || (current.decision && !incoming.decision)) return current
  if (!isActive(current) && isActive(incoming)) return current
  return incoming
}

export function saveRun(client: QueryClient, run: Run) {
  const latest = client.setQueryData<Run>(['run', run.id], current => newerRun(current, run))!
  client.setQueryData<Conversation>(['thread', run.chat_id], thread => {
    if (!thread) return
    const present = thread.runs.some(item => item.id === run.id)
    return {
      ...thread,
      runs: present ? thread.runs.map(item => item.id === run.id ? newerRun(item, latest) : item) : [...thread.runs, latest],
    }
  })
}

export function refreshLists(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ['widget-data', { kind: 'activity' }] })
  for (const key of ['threads', 'automations', 'memories', 'notifications', 'diagnostics']) {
    void client.invalidateQueries({ queryKey: [key] })
  }
}

export function runPath(chatId: string, runId: string) {
  return `${chatId}/${runId}`
}

export function useRunSnapshot(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['run', id],
    queryFn: ({ signal }) => request<Run>(`/api/v1/runs/${encodeURIComponent(id!)}`, { signal }),
    enabled: enabled && Boolean(id),
    staleTime: 0,
    retry: false,
  })
}

export function useConversation(chatId: string, mode: 'stream' | 'poll' = 'stream') {
  const client = useQueryClient()
  return useQuery({
    queryKey: ['thread', chatId],
    enabled: Boolean(chatId),
    queryFn: async ({ signal }) => {
      const thread = await request<Conversation>(`/api/v1/threads/${encodeURIComponent(chatId)}`, { signal })
      const current = client.getQueryData<Conversation>(['thread', chatId])
      if (!current) return thread
      const runs = new Map(current.runs.map(run => [run.id, run]))
      return { ...thread, runs: thread.runs.map(run => newerRun(runs.get(run.id), run)) }
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const thread = query.state.data
      if (!thread) return false
      if (thread.runs.some(isActive)) return mode === 'poll' ? 5000 : false
      return thread.automation_id || thread.runs.some(run => run.status === 'waiting') ? 15_000 : false
    },
  })
}

function applyEvent(run: Run, event: RunEvent): Run {
  const next = { ...run, sequence: event.sequence }
  switch (event.type) {
    case 'delta': {
      const last = run.blocks.at(-1)
      const text = event.text ?? ''
      next.blocks = last?.type === 'text'
        ? [...run.blocks.slice(0, -1), { type: 'text', text: last.text + text }]
        : [...run.blocks, { type: 'text', text }]
      break
    }
    case 'block':
      if (event.block) next.blocks = [...run.blocks, event.block]
      break
    case 'stage':
    case 'tool':
      next.events = [...run.events, event]
      break
    case 'status':
      if (event.status === 'running') next.status = event.status
  }
  return next
}

export function useRunStream(run: Run) {
  const client = useQueryClient()
  const [reconnecting, setReconnecting] = useState(false)
  const active = isActive(run)
  const { id, chat_id: chatId } = run

  useEffect(() => {
    if (!active) return
    const endpoint = `/api/v1/runs/${encodeURIComponent(id)}`
    const controller = new AbortController()
    const { signal } = controller
    let stream: EventSource | undefined
    let timer: number | undefined
    let delay = 750
    let syncing = false
    const current = () => client.getQueryData<Conversation>(['thread', chatId])?.runs.find(item => item.id === id)

    function close() {
      window.clearTimeout(timer)
      stream?.close()
      stream = undefined
    }

    function retry() {
      close()
      setReconnecting(true)
      timer = window.setTimeout(sync, delay)
      delay = Math.min(delay * 2, 12_000)
    }

    async function sync() {
      if (syncing || signal.aborted) return
      syncing = true
      close()
      try {
        const snapshot = await request<Run>(endpoint, { signal }, 10_000)
        if (signal.aborted) return
        saveRun(client, snapshot)
        if (!isActive(snapshot)) {
          setReconnecting(false)
          refreshLists(client)
        } else {
          connect()
        }
      } catch {
        if (!signal.aborted) retry()
      } finally {
        syncing = false
      }
    }

    function connect() {
      const latest = current()
      if (!latest || !isActive(latest) || signal.aborted) return
      const source = new EventSource(eventUrl(`${endpoint}/events?after=${latest.sequence}`))
      stream = source
      source.onopen = () => {
        if (stream === source) setReconnecting(false)
      }
      source.addEventListener('run', message => {
        if (stream !== source) return
        const previous = current()
        if (!previous || !isActive(previous)) return
        let event: RunEvent
        try {
          event = JSON.parse(message.data)
        } catch {
          retry()
          return
        }
        if (event.sequence <= previous.sequence) return
        if (event.sequence !== previous.sequence + 1 || (event.type === 'status' && event.status !== 'running' && event.status !== 'queued')) {
          void sync()
          return
        }
        delay = 750
        saveRun(client, applyEvent(previous, event))
      })
      source.addEventListener('end', () => {
        if (stream === source) void sync()
      })
      source.onerror = () => {
        if (stream === source) retry()
      }
    }

    connect()
    window.addEventListener('online', sync)
    return () => {
      controller.abort()
      close()
      window.removeEventListener('online', sync)
    }
  }, [active, chatId, client, id])
  return active && reconnecting
}
