import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { History, Settings2, Square } from 'lucide-react'
import type { Run } from '@stockllm/contracts'
import { request } from '@/api'
import { markResultRead } from '@/hooks/workspace-queries'
import { isActive, refreshLists, runLabel, runPath, saveRun, useConversation, useRunSnapshot } from '@/hooks/use-run-stream'
import { formatDataTime } from '@/lib/date'
import { Composer, type FollowUp, type Intent } from '@/components/chat/Composer'
import { ResearchTurn } from '@/components/chat/ResearchTurn'
import { WorkspaceFiles } from '@/components/chat/WorkspaceFiles'
import { usePreferences } from '@/hooks/use-preferences'
import { QueryState, RequestError } from '@/components/management/Management'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerProvider, MessageScrollerViewport, useMessageScroller } from '@/components/ui/message-scroller'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

type ChatPageProps = {
  chatId: string
  targetRunId: string
  jump: number
  initialIntent: Intent
  codes: string[]
  title: string
  menu: ReactNode
  onOpenChat: (id: string) => void
  onSettings: () => void
}

function RunHistory({ runs, onOpenChat, onCancel, stopping }: { runs: Run[]; onOpenChat: ChatPageProps['onOpenChat']; onCancel: (id: string) => void; stopping: boolean }) {
  const [open, setOpen] = useState(false)
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger render={<Button variant="ghost" size="sm" />}>
      <History data-icon="inline-start" />运行记录
    </SheetTrigger>
    <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-md">
      <SheetHeader>
        <SheetTitle>运行记录</SheetTitle>
        <SheetDescription>本对话共 {runs.length} 次研究，按时间倒序排列。</SheetDescription>
      </SheetHeader>
      <ItemGroup className="min-h-0 overflow-y-auto px-4 pb-4">
        {runs.slice().reverse().map(run => <Item key={run.id} variant="outline" size="sm">
          <ItemContent className="min-w-0 basis-full">
            <ItemTitle>
              <Badge variant={run.status === 'failed' ? 'destructive' : 'secondary'}>{runLabel(run)}</Badge>
              {run.trial ? '试跑' : run.automation_id ? '自动化' : '对话'}
            </ItemTitle>
            <ItemDescription title={run.prompt} className="wrap-anywhere">{run.prompt}</ItemDescription>
            <span className="text-xs text-muted-foreground">{formatDataTime(run.created_at)}</span>
          </ItemContent>
          <ItemActions>
            <Button variant="outline" size="sm" onClick={() => {
              setOpen(false)
              onOpenChat(runPath(run.chat_id, run.id))
            }}>查看结果</Button>
            {isActive(run) && <Button variant="ghost" size="sm" disabled={stopping} onClick={() => onCancel(run.id)}>
              <Square data-icon="inline-start" />停止
            </Button>}
          </ItemActions>
        </Item>)}
      </ItemGroup>
    </SheetContent>
  </Sheet>
}

function ChatContent({ chatId, targetRunId, jump, initialIntent, codes, title, menu, onOpenChat, onSettings }: ChatPageProps) {
  const client = useQueryClient()
  const thread = useConversation(chatId)
  const recent = thread.data?.runs ?? []
  const missing = Boolean(targetRunId && thread.data && !recent.some(run => run.id === targetRunId))
  const history = useRunSnapshot(targetRunId, missing)
  const archived = missing && history.isSuccess && history.data.chat_id === chatId && !isActive(history.data) ? history.data : undefined
  const runs = archived ? [archived, ...recent] : recent
  const latest = runs.at(-1)
  const active = runs.find(isActive)
  const runsById = new Map(runs.map(run => [run.id, run]))
  const trials = new Map<string, Run>()
  const draftsByTrial = new Map<string, string>()
  for (const run of runs) {
    if (run.status !== 'waiting') continue
    const trialId = run.blocks.find(block => block.type === 'automation')?.trial_run_id
    const trial = trialId && runsById.get(trialId)
    if (!trial || !trial.trial) continue
    trials.set(run.id, trial)
    draftsByTrial.set(trial.id, run.id)
  }
  const [followUp, setFollowUp] = useState<FollowUp>()
  const prefs = usePreferences()
  const { scrollToMessage } = useMessageScroller()
  const jumped = useRef('')
  const target = runsById.get(targetRunId)
  const targetId = target?.id
  const targetMessage = target && isActive(target) ? target.id : `${targetId}-result`
  const hasNotification = Boolean(target?.automation_id && !target.trial && (target.status === 'complete' || target.status === 'failed'))
  useEffect(() => {
    if (!targetId) { jumped.current = ''; return }
    const key = `${targetId}/${jump}`
    if (jumped.current === key) return
    const frame = requestAnimationFrame(() => {
      if (!scrollToMessage(targetMessage, { align: 'start', behavior: 'instant' })) return
      jumped.current = key
      if (hasNotification) void markResultRead(client, targetId)
    })
    return () => cancelAnimationFrame(frame)
  }, [client, targetId, targetMessage, jump, hasNotification, scrollToMessage])

  const cancel = useMutation({
    mutationFn: (id: string) => request<Run>(`/api/v1/runs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
    onSuccess: run => {
      saveRun(client, run)
      refreshLists(client)
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['thread', chatId] }),
  })
  const composer = <Composer
    chatId={chatId}
    automationId={thread.data?.automation_id}
    initialIntent={initialIntent}
    initialCodes={codes}
    latest={latest}
    followUp={followUp}
    clearFollowUp={() => setFollowUp(undefined)}
    onOpenChat={onOpenChat}
    onSettings={onSettings}
    onStop={active ? () => cancel.mutate(active.id) : undefined}
    stopping={cancel.isPending}
  />
  return <>
    <header className="flex h-14 shrink-0 items-center gap-2 px-4">
      {menu}
      <h1 className="min-w-0 flex-1 truncate text-sm font-medium" title={thread.data?.title || title}>{thread.data?.title || title}</h1>
      {prefs.data && <Button size="sm" variant="ghost" className="hidden min-w-0 max-w-48 sm:inline-flex" onClick={onSettings}>
        <Settings2 data-icon="inline-start" /><span className="truncate">{prefs.data.key_configured ? prefs.data.model : '模型设置'}</span>
      </Button>}
      {chatId && <WorkspaceFiles id={chatId} />}
      {latest && <RunHistory runs={runs} onOpenChat={onOpenChat} onCancel={cancel.mutate} stopping={cancel.isPending} />}
    </header>
    {missing && !thread.isFetching && !archived && (history.isSuccess
      ? <p role="status" className="px-4 text-sm text-muted-foreground">当前对话中未找到所选结果。</p>
      : <QueryState query={history} />)}
    {chatId && !thread.data ? <div className="mx-auto w-full max-w-3xl p-6"><QueryState query={thread} /></div> : !latest
      ? <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{composer}</div>
      : <>
        {thread.error && <RequestError error={thread.error} retry={() => void thread.refetch()} />}
        <MessageScroller className="flex-1">
          <MessageScrollerViewport aria-label="研究对话">
            <MessageScrollerContent className="mx-auto w-full max-w-4xl px-4 pt-4 pb-8 sm:px-6">
              {runs.map(run => <ResearchTurn key={run.id} run={run} ask={setFollowUp} onOpenChat={onOpenChat}
                trial={trials.get(run.id)} draftId={draftsByTrial.get(run.id)} />)}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton aria-label="回到最新消息" />
        </MessageScroller>
        <div className="max-h-[50dvh] shrink-0 overflow-y-auto pt-2">
          <RequestError error={cancel.error} />
          {composer}
        </div>
      </>}
  </>
}

export function ChatPage(props: ChatPageProps) {
  return <MessageScrollerProvider autoScroll defaultScrollPosition="last-anchor">
    <ChatContent {...props} />
  </MessageScrollerProvider>
}
