import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bookmark, CalendarClock, Check, Pencil, Play, X } from 'lucide-react'
import type { AutomationSpec, Block, Run } from '@stockllm/contracts'
import { request } from '@/api'
import { isActive, refreshLists, runLabel, runPath, saveRun } from '@/hooks/use-run-stream'
import { RequestError } from '@/components/management/Management'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemHeader, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { AutomationChanges, AutomationFields, compareDrafts, normalizeDraft, schedule, useAutomationDraft } from './AutomationFields'
import { mcpSummary, outputBudget, strategies } from '@/lib/study'

type LocalDraft = { draft: AutomationSpec; trialId?: string }

function DraftEditor({ draft, trialId, disabled, onSave }: LocalDraft & {
  disabled: boolean
  onSave: (value: LocalDraft) => void
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(draft)
  const [base, setBase] = useState(trialId)
  const { scope, draft: normalized, valid } = useAutomationDraft(value)
  const change = (patch: Partial<AutomationSpec>) => setValue(current => ({ ...current, ...patch }))
  return <Dialog open={open} onOpenChange={next => {
    if (next) { setValue(draft); setBase(trialId) }
    setOpen(next)
  }}>
    <DialogTrigger disabled={disabled} render={<Button variant="outline" size="sm" />}><Pencil data-icon="inline-start" />编辑</DialogTrigger>
    <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-xl">
      <DialogHeader className="shrink-0 pr-6">
        <DialogTitle>编辑自动化草稿</DialogTitle>
        <DialogDescription>{base !== trialId
          ? '其他窗口已更新试跑。可以先保留这里的输入，再核对两个版本。'
          : '使用运行当天的数据。更新草稿后需要重新试跑。'}</DialogDescription>
      </DialogHeader>
      <form className="flex min-h-0 min-w-0 flex-col gap-4" onSubmit={event => {
        event.preventDefault()
        if (!valid) return
        onSave({draft:normalized, trialId:base})
        setOpen(false)
      }}>
        <div className="-mx-4 min-h-0 overflow-y-auto px-4 py-1">
          <AutomationFields value={value} change={change} scope={scope} />
        </div>
        <DialogFooter className="shrink-0 flex-row justify-end">
          <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
          <Button type="submit" disabled={!valid}>{base !== trialId ? '保留输入并核对' : '更新草稿'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

type Decision = { decision: 'approved' | 'rejected'; draft?: AutomationSpec; trial?: boolean; content?: string }
type DecisionBlock = Extract<Block, { type: 'automation' | 'memory' }>

export type TrialProps = { trial?: Run }

export function DecisionCard({ run, block, trial: savedTrial, onOpenChat }: TrialProps & { run: Run; block: DecisionBlock; onOpenChat: (id: string) => void }) {
  const client = useQueryClient()
  const [edited, setEdited] = useState<LocalDraft>()
  const trialId = block.type === 'automation' ? block.trial_run_id : undefined
  const changes = edited && block.type === 'automation' && edited.trialId !== trialId
    ? compareDrafts(block.draft, edited.draft) : []
  const conflict = changes.length > 0
  const local = edited && (edited.trialId === trialId || conflict) ? edited : undefined
  const trial = !local && savedTrial?.id === trialId ? savedTrial : undefined
  const [memory, setMemory] = useState<string>()
  const draft = block.type === 'automation' ? normalizeDraft(local?.draft ?? block.draft) : undefined
  const text = block.type === 'memory' ? memory ?? block.content : ''
  const action = useMutation({
    mutationFn: (value: Decision) => request<Run>(`/api/v1/runs/${encodeURIComponent(run.id)}/decisions`, {
      method: 'POST', body: JSON.stringify({
        ...value, trial_run_id: trialId,
      }),
    }),
    onSuccess: async result => {
      await client.cancelQueries({ queryKey: ['thread', result.chat_id] })
      saveRun(client, result)
      refreshLists(client)
      if (result.chat_id !== run.chat_id) onOpenChat(result.chat_id)
    },
    onSettled: async result => {
      await client.invalidateQueries({ queryKey: ['thread', run.chat_id] })
      if (result?.trial) setEdited(undefined)
    },
  })
  if (run.status !== 'waiting' || run.decision) {
    if (!run.decision) return null
    return <Trace>
      <TraceLine>
        <TraceIcon>{run.decision === 'approved' ? <Check /> : <X />}</TraceIcon>
        <TraceTitle>{run.decision === 'approved' ? block.type === 'automation' ? '已创建自动化' : '已保存偏好' : '已拒绝此请求'}</TraceTitle>
        {run.decision === 'approved' && block.type === 'automation' &&
          <TraceDescription className="min-w-0 shrink truncate" title={block.draft.name}>{block.draft.name}</TraceDescription>}
      </TraceLine>
    </Trace>
  }
  const pending = action.isPending || Boolean(savedTrial && isActive(savedTrial))
  const needsSnapshot = draft?.trigger === 'disclosure' && trial?.status === 'complete' && trial.disclosure_count === undefined
  const passed = trial?.status === 'complete' && !trial.issue && !needsSnapshot
  const trialGuide = trial?.issue === 'partial' ? '试跑资料不完整，请查看缺失原因，调整后重新试跑。'
    : needsSnapshot ? '这次试跑没有公告目录快照，请重新试跑。'
    : passed ? '试跑已完成，核对结果后确认创建。' : '先试跑当前草稿，确认创建后才会启用。'
  const permissions = draft && [draft.use_memory && '偏好', draft.use_knowledge && '知识库', draft.use_mcp && 'MCP'].filter(Boolean).join('、')
  return <Item variant="outline" size="sm">
    <ItemHeader>
      <ItemMedia variant="icon">{draft ? <CalendarClock /> : <Bookmark />}</ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>{draft ? '确认自动化任务' : '确认保存长期偏好'}</ItemTitle>
        <ItemDescription>{draft ? trialGuide : '保存后，允许使用记忆的研究可以引用这条偏好。'}</ItemDescription>
      </ItemContent>
    </ItemHeader>
    <ItemContent className="min-w-0 basis-full">
      {draft ? <div className="flex flex-col gap-2 wrap-anywhere">
        <strong>{draft.name}</strong>
        {draft.prompt !== draft.name && <p className="whitespace-pre-wrap">{draft.prompt}</p>}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">执行</dt><dd>{schedule(draft)}{draft.trigger !== 'manual' && '（北京时间）'} · {draft.changes_only ? '仅报告变化' : '每次报告'}</dd>
          {draft.trigger === 'disclosure' && <><dt className="text-muted-foreground">跟踪起点</dt>
            <dd>{trial?.disclosure_count !== undefined ? `试跑时的 ${trial.disclosure_count} 个公告版本` : '成功试跑时的公告目录'}，仅提醒后续新增和更正。</dd></>}
          <dt className="text-muted-foreground">范围</dt><dd>{draft.watchlist ? '运行时的自选股' : draft.codes.length ? `固定 ${draft.codes.length} 家 · ${draft.codes.join('、')}` : '按研究要求'}</dd>
          <dt className="text-muted-foreground">方法</dt><dd>{draft.skill || '自动选择'}{draft.strategy && ` · ${strategies[draft.strategy]}`}{draft.max_steps && ` · 最多 ${draft.max_steps} 步`}</dd>
          <dt className="text-muted-foreground">总输出上限</dt><dd>{outputBudget(draft)} · 每次运行独立计算</dd>
          <dt className="text-muted-foreground">权限</dt><dd>{permissions || '不使用额外资料或工具'}{draft.use_knowledge && `（${draft.document_ids?.length ? `指定 ${draft.document_ids.length} 份资料` : '全部可用资料'}）`}</dd>
          {draft.use_mcp && <><dt className="text-muted-foreground">MCP</dt><dd>{mcpSummary(draft.mcp_scope)}</dd></>}
        </dl>
        {permissions && <p className="text-xs text-muted-foreground">授权内容可能发送给配置的外部模型或工具服务。</p>}
        {trial && <div className="flex flex-wrap items-center gap-2" role="status">
          {isActive(trial) && <Spinner />}
          试跑{runLabel(trial)}
          <Button variant="link" size="xs" onClick={() => onOpenChat(runPath(trial.chat_id, trial.id))}>查看试跑结果</Button>
          {trial.error && <p className="basis-full">{trial.error}</p>}
        </div>}
      </div> : <Textarea aria-label="偏好内容" className="max-h-44" disabled={pending} value={text} onChange={event => setMemory(event.target.value)} />}
    </ItemContent>
    {conflict && edited && <Alert className="min-w-0 basis-full">
      <AlertTitle>其他窗口已更新草稿，上方保留了本地修改</AlertTitle>
      <AlertDescription className="min-w-0 wrap-anywhere">
        <AutomationChanges changes={changes} labels={['新版', '本地']} />
        <p>保留本地版本后需重新试跑，试跑时才会替换新版。</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={pending} onClick={() => { setEdited(undefined); action.reset() }}>采用新版</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => { setEdited({ ...edited, trialId }); action.reset() }}>保留本地版本</Button>
        </div>
      </AlertDescription>
    </Alert>}
    <RequestError error={action.error} />
    <ItemFooter className="flex-wrap">
      <Button variant="ghost" size="sm" disabled={pending || conflict} onClick={() => action.mutate({ decision: 'rejected' })}>拒绝</Button>
      <ItemActions className="flex-wrap">
        {draft && <DraftEditor draft={draft} trialId={trialId} disabled={pending || Boolean(conflict)} onSave={value => {
          setEdited(value)
          action.reset()
        }} />}
        {draft && <Button variant={passed ? 'outline' : 'default'} size="sm" disabled={pending || conflict} onClick={() => action.mutate({ decision: 'approved', draft, trial: true })}>
          {action.isPending && action.variables?.trial ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}{trial ? '重新试跑' : '试跑'}
        </Button>}
        <Button size="sm" disabled={pending || (draft ? !passed : !text.trim())} onClick={() => action.mutate(draft
          ? { decision: 'approved', draft }
          : { decision: 'approved', content: text.trim() })}>
          {action.isPending && !action.variables?.trial && <Spinner data-icon="inline-start" />}{draft ? '确认创建' : '确认保存'}
        </Button>
      </ItemActions>
    </ItemFooter>
  </Item>
}
