import { useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Columns3, Ellipsis, FlaskConical, History, MessageSquarePlus, Pause, Pencil, Play, ShieldAlert, Trash2 } from 'lucide-react'
import { automationsQuery, refreshAutomation } from '@/hooks/workspace-queries'
import { formatDataTime } from '@/lib/date'
import { resetKnowledgeCaches } from '@/hooks/use-documents'
import { request } from '../api'
import type { Automation, AutomationSpec, Run, RunStatus } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { AutomationFields, schedule, useAutomationDraft } from '@/components/chat/AutomationFields'
import { mcpSummary, outputBudget, strategies } from '@/lib/study'
import { formatCost } from '@/lib/format'
import { ConfirmAction, QueryState, RequestError, type ManagementProps } from '@/components/management/Management'
import { RunComparison } from '@/components/management/RunComparison'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Spinner } from '@/components/ui/spinner'
import { isActive, runPath, saveRun, statusLabel } from '@/hooks/use-run-stream'

function toDraft(task: Automation): AutomationSpec {
  return {
    name: task.name, prompt: task.prompt, codes: task.codes, watchlist: task.watchlist,
    trigger: task.trigger, time: task.time, weekday: task.weekday, changes_only: task.changes_only,
    data_mode: task.data_mode, strategy: task.strategy, skill: task.skill, max_steps: task.max_steps, max_output_tokens: task.max_output_tokens,
    use_memory: task.use_memory ?? false, use_knowledge: task.use_knowledge ?? false,
    use_mcp: task.use_mcp ?? false, mcp_scope:task.mcp_scope, document_ids: task.document_ids,
  }
}

function reviewFields(spec: AutomationSpec) {
  return {
    任务名称: spec.name,
    研究要求: spec.prompt,
    研究范围: spec.watchlist ? '运行时的自选股' : spec.codes.join('、') || '按研究要求',
    执行时间: schedule(spec),
    数据来源: spec.data_mode === 'live' ? '真实数据' : '示例数据',
    研究方法: spec.skill || '自动选择',
    筛选策略: spec.strategy ? strategies[spec.strategy] : '未指定',
    长期偏好: spec.use_memory ? '允许' : '不使用',
    知识库: spec.use_knowledge ? spec.document_ids?.join('、') || '个人与本任务的可用资料' : '不使用',
    MCP: spec.use_mcp ? mcpSummary(spec.mcp_scope) : '不使用',
    步数上限: String(spec.max_steps ?? '默认'),
    总输出上限: outputBudget(spec),
    结果: spec.changes_only ? '仅报告变化' : '每次报告',
  }
}

function PermissionNotice({ value }: { value: AutomationSpec }) {
  if (!value.use_memory && !value.use_knowledge && !value.use_mcp) return null
  const allowed = [value.use_memory && '长期偏好', value.use_knowledge && '知识库片段'].filter(Boolean).join('和')
  return <Alert>
    <ShieldAlert /><AlertTitle>请核对外部访问权限</AlertTitle>
    <AlertDescription>
      {allowed && `每次执行都可能将${allowed}发送给外部模型。`}
      {value.use_mcp && <p className="wrap-anywhere">调用时请求参数会发送到这些服务。{mcpSummary(value.mcp_scope)}</p>}
    </AlertDescription>
  </Alert>
}

type TaskProps = { task: Automation; onClose: () => void }

function TaskEditor({ task, onClose }: TaskProps) {
  const client = useQueryClient()
  const [draft, setDraft] = useState(() => toDraft(task))
  const [review, setReview] = useState(false)
  const original = reviewFields(task)
  const { scope, draft: normalized, valid } = useAutomationDraft(draft)
  const updated = reviewFields(normalized)
  const changes = (Object.keys(original) as (keyof typeof original)[]).filter((key) => original[key] !== updated[key])
  const canReview = valid && changes.length > 0
  const save = useMutation({
    mutationFn: () => request<Automation>(`/api/v1/automations/${encodeURIComponent(task.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ revision: task.revision, draft: normalized }),
    }),
    onSuccess: async () => {
      await refreshAutomation(client, task)
      onClose()
    },
    onError: () => void client.invalidateQueries(automationsQuery),
  })
  const change = (patch: Partial<AutomationSpec>) => setDraft((previous) => ({ ...previous, ...patch }))
  return <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose() }}>
    <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-xl" showCloseButton={!save.isPending}>
      <DialogHeader className="shrink-0 pr-6">
        <DialogTitle>{review ? '确认任务变更' : '编辑自动化草稿'}</DialogTitle>
        <DialogDescription>当前为第 {task.revision} 版。{review
          ? '保存后将停止旧版本尚未完成的运行，并重置变化对比基线。'
          : '按北京时间执行，研究日期取运行当天。'}</DialogDescription>
      </DialogHeader>
      {review ? <>
        <div className="-mx-4 flex min-h-0 flex-col gap-3 overflow-y-auto px-4">
          <dl className="flex min-w-0 flex-col gap-3">
            {changes.map((key) => <div key={key} className="flex min-w-0 flex-col gap-1">
              <dt className="font-medium">{key}</dt>
              <dd className="text-muted-foreground whitespace-pre-wrap wrap-anywhere">原值　{original[key]}</dd>
              <dd className="whitespace-pre-wrap wrap-anywhere">改为　{updated[key]}</dd>
            </div>)}
          </dl>
          <PermissionNotice value={draft} />
          <RequestError error={save.error} />
        </div>
        <DialogFooter className="shrink-0 flex-row justify-end">
          <Button variant="outline" disabled={save.isPending} onClick={() => { save.reset(); setReview(false) }}>返回编辑</Button>
          <Button disabled={!canReview || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner data-icon="inline-start" />}确认保存
          </Button>
        </DialogFooter>
      </> : <form className="flex min-h-0 min-w-0 flex-col gap-4" onSubmit={(event) => {
        event.preventDefault()
        if (canReview) setReview(true)
      }}>
        <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-1">
          <AutomationFields value={draft} change={change} scope={scope} automationId={task.id} />
          <PermissionNotice value={draft} />
        </div>
        <DialogFooter className="shrink-0 flex-row justify-end">
          <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
          <Button type="submit" disabled={!canReview}>核对变更</Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>
}

function RunBadge({ status }: { status: RunStatus }) {
  return <Badge variant={status === 'failed' ? 'destructive' : 'outline'}>
    {(status === 'running' || status === 'queued') && <Spinner data-icon="inline-start" />}{statusLabel[status]}
  </Badge>
}

function HistoryDialog({ task, onOpenChat, onClose }: TaskProps & ManagementProps) {
  const [compare, setCompare] = useState(false)
  const runs = useQuery({
    queryKey: ['automation-runs', task.id],
    queryFn: ({ signal }) => request<Run[]>(`/api/v1/runs?${new URLSearchParams({ automation_id: task.id })}`, { signal }),
    staleTime: 0,
    refetchInterval: (query) => query.state.data?.some(isActive) ? 3000 : false,
  })
  const completed = runs.data?.filter(run => run.status === 'complete' && !run.trial &&
    !run.blocks.some(block => block.type === 'notice' && block.reason)) ?? []
  const comparing = compare && completed.length >= 2
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
      <DialogHeader className="min-w-0 pr-6">
        <DialogTitle>{comparing ? '对比运行结果' : '运行历史'}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{task.name} · 北京时间 · {comparing ? '仅对比正式运行，试跑保留在历史中' : '最新记录在前'}</DialogDescription>
      </DialogHeader>
      <QueryState query={runs} />
      {runs.data?.length === 0 && <EmptyState title="尚未运行" description="试运行和正式运行的记录都会显示在这里。" />}
      {runs.data?.length ? <>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={completed.length < 2} onClick={() => setCompare(!comparing)}>
            {comparing ? <History data-icon="inline-start" /> : <Columns3 data-icon="inline-start" />}{comparing ? '返回历史' : '对比运行结果'}
          </Button>
          {!comparing && <span className="text-xs text-muted-foreground">{completed.length < 2 ? '至少需要两次完整的正式结果。' : '默认对比最近两次完整的正式结果。'}</span>}
        </div>
        {comparing ? <RunComparison runs={completed} onOpenChat={onOpenChat} /> : <ItemGroup className="@container/history">
          {runs.data.map(run => <Item key={run.id} size="sm" variant="outline"
            className="grid grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/history:grid-cols-[minmax(0,1fr)_9rem_auto]">
            <ItemContent className="col-span-full min-w-0 @min-[32rem]/history:col-span-1">
              <ItemTitle className="max-w-full flex-wrap">{formatDataTime(run.created_at)}
                <RunBadge status={run.status} />
                {run.blocks.some(block => block.type === 'notice' && block.reason === 'partial') && <Badge variant="outline">资料不完整</Badge>}
                {run.blocks.some(block => block.type === 'notice' && block.reason === 'no_disclosures') && <Badge variant="outline">无新公告</Badge>}
              </ItemTitle>
              <ItemDescription className="wrap-anywhere">{run.trial ? '试运行' : '正式运行'} · 第 {run.revision ?? '—'} 版 · {run.model ?? '未记录模型'}</ItemDescription>
              {run.scheduled_at && <p className="text-xs text-muted-foreground">
                {run.catch_up_from ? `合并补跑 ${formatDataTime(run.catch_up_from)} 至 ` : '计划时间 '}
                {formatDataTime(run.scheduled_at)}
              </p>}
              {run.error && <p className="wrap-anywhere">{run.error}</p>}
            </ItemContent>
            <div className="min-w-0 text-xs text-muted-foreground tabular-nums wrap-anywhere">
              <p>Token 用量 {run.usage ? (run.usage.input + run.usage.output).toLocaleString('zh-CN') : '未知'}</p>
              <p>预估费用 {formatCost(run.usage?.cost)}</p>
            </div>
            <ItemActions><Button variant="outline" size="sm" onClick={() => onOpenChat(runPath(run.chat_id, run.id))}>
              查看结果<ArrowUpRight data-icon="inline-end" />
            </Button></ItemActions>
          </Item>)}
        </ItemGroup>}
      </> : null}
      <DialogFooter><DialogClose render={<Button variant="outline" />}>关闭</DialogClose></DialogFooter>
    </DialogContent>
  </Dialog>
}

type Operation = 'toggle' | 'trial' | 'run' | 'delete'

function ConfirmTask({ task, operation, onClose, onOpenChat }: TaskProps & ManagementProps & { operation: Operation }) {
  const client = useQueryClient()
  const [requestId] = useState(() => crypto.randomUUID())
  const execute = operation === 'trial' || operation === 'run'
  const title = operation === 'delete' ? '删除任务' : operation === 'trial' ? '试运行'
    : operation === 'run' ? '立即运行' : task.enabled ? '暂停任务' : '启用任务'
  const detail = operation === 'delete' ? '删除将停止未完成的运行并撤回此任务的专属文档。任务配置和专属文档无法恢复，结果对话仍保留。'
    : operation === 'trial' ? '试运行可能消耗模型额度，不会更新正式基线或发送正式通知。'
    : operation === 'run' ? '本次计入正式运行，可能消耗模型额度、更新跟踪基线并产生提醒。原定时间不变。'
      : task.enabled ? '暂停将停止未完成的运行，后续不再自动执行。' : '启用后将停止旧版本未完成的运行，按当前规则执行。'
  const action = useMutation({
    mutationFn: async () => {
      const path = `/api/v1/automations/${encodeURIComponent(task.id)}`
      if (execute) return request<Run>(`${path}/run`, {
        method:'POST', body:JSON.stringify({trial:operation === 'trial',revision:task.revision,request_id:requestId}),
      })
      if (operation === 'delete') await request<void>(path, { method: 'DELETE' })
      else await request<Automation>(path, { method: 'PATCH', body: JSON.stringify({ revision: task.revision, enabled: !task.enabled }) })
    },
    onSuccess: async (run) => {
      if (run) saveRun(client, run)
      if (operation === 'delete') await resetKnowledgeCaches(client)
      await refreshAutomation(client, task)
      onClose()
      if (run) onOpenChat(runPath(run.chat_id, run.id))
    },
    onError: () => void client.invalidateQueries(automationsQuery),
  })
  return <ConfirmAction title={`${title}？`} description={`「${task.name}」第 ${task.revision} 版。${detail}`}
    action={`确认${title}`} destructive={operation === 'delete'} pending={action.isPending} error={action.error}
    onCancel={onClose} onConfirm={() => action.mutate()}>
    {(execute || (operation === 'toggle' && !task.enabled)) && <>
      <div className="flex flex-col gap-1 text-sm wrap-anywhere">
        <p>{schedule(task)} · {task.data_mode === 'live' ? '真实数据' : '示例数据'}</p>
        <p>{reviewFields(task).研究范围}</p>
        <p>总输出上限 {outputBudget(task)} · 本次所有轮次共用</p>
        <p className="whitespace-pre-wrap">{task.prompt}</p>
      </div>
      <PermissionNotice value={task} />
    </>}
  </ConfirmAction>
}

export function AutomationsPage({ onOpenChat, onCreate }: ManagementProps & { onCreate: () => void }) {
  const [active, setActive] = useState<{ task: Automation; operation: Operation | 'edit' | 'history' }>()
  const tasks = useQuery({
    ...automationsQuery,
    staleTime: 0,
    refetchInterval: (query) => query.state.data?.some((task) => task.last_status === 'running' || task.last_status === 'queued') ? 5000 : 60_000,
    refetchOnWindowFocus: true,
  })
  const close = () => setActive(undefined)
  return <Card>
    <CardHeader>
      <CardTitle className="max-sm:col-span-full">自动化任务</CardTitle>
      <CardDescription className="max-sm:col-span-full">在对话中选择预设或描述研究要求，试跑成功并确认后启用。时间均为北京时间。</CardDescription>
      <CardAction className="max-sm:col-span-full max-sm:row-start-3 max-sm:mt-2 max-sm:justify-self-start">
        <Button onClick={onCreate}><MessageSquarePlus data-icon="inline-start" />在对话中创建</Button>
      </CardAction>
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      <QueryState query={tasks} />
      {tasks.data?.length === 0 && <EmptyState title="还没有自动化任务" description="试着在对话中说「每个交易日收盘后，帮我复盘自选股」。" />}
      {tasks.data?.length ? <ItemGroup className="@container/tasks">
        {tasks.data.map(task => <Item key={task.id} variant="outline" size="sm"
          className="grid grid-cols-1 items-start gap-3 p-4 @min-[33rem]/tasks:grid-cols-[minmax(0,1fr)_14rem] @min-[50rem]/tasks:grid-cols-[minmax(0,1fr)_14rem_17rem] @min-[50rem]/tasks:items-center">
          <ItemContent className="min-w-0 gap-1.5">
            <ItemTitle className="max-w-full">
              <Button variant="link" size="sm" className="h-auto max-w-full min-w-0 justify-start px-0 py-0 text-left whitespace-normal has-data-[icon=inline-end]:px-0" onClick={() => onOpenChat(task.chat_id)}>
                <span className="line-clamp-2 wrap-anywhere" title={task.name}>{task.name}</span><ArrowUpRight data-icon="inline-end" />
              </Button>
            </ItemTitle>
            {task.prompt !== task.name && <ItemDescription className="wrap-anywhere" title={task.prompt}>{task.prompt}</ItemDescription>}
            <p className="text-xs text-muted-foreground wrap-anywhere">{reviewFields(task).研究范围} · {task.data_mode === 'live' ? '真实数据' : '示例数据'} · 第 {task.revision} 版</p>
          </ItemContent>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={task.enabled ? 'secondary' : 'outline'}>{task.enabled ? '已启用' : '已暂停'}</Badge>
              {schedule(task)}
            </div>
            {task.enabled && task.next_run_at && <p className="text-xs text-muted-foreground tabular-nums">下次 {formatDataTime(task.next_run_at)}</p>}
            <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground tabular-nums">
              {task.last_run_at && `上次 ${formatDataTime(task.last_run_at)}`}
              {task.last_status ? <RunBadge status={task.last_status} /> : '尚未运行'}
            </div>
          </div>
          <ItemActions className="col-span-full min-w-0 flex-wrap gap-1.5 @max-[20rem]/tasks:[&_svg[data-icon]]:hidden @min-[50rem]/tasks:col-span-1 @min-[50rem]/tasks:justify-end">
            <Button size="sm" disabled={task.enabled && (task.last_status === 'running' || task.last_status === 'queued')}
              onClick={() => setActive({ task, operation: task.enabled ? 'run' : 'toggle' })}>
              <Play data-icon="inline-start" />{task.enabled ? '立即运行' : '启用'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setActive({ task, operation: 'history' })}><History data-icon="inline-start" />历史</Button>
            <Button size="sm" variant="outline" onClick={() => setActive({ task, operation: 'edit' })}><Pencil data-icon="inline-start" />编辑</Button>
            <Menu.Root>
              <Menu.Trigger render={<Button size="icon-sm" variant="ghost" />} aria-label={`${task.name}的更多操作`} title="更多操作"><Ellipsis /></Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner align="end" sideOffset={4} className="isolate z-50">
                  <Menu.Popup className="min-w-36 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none">
                    <Menu.Group className="*:flex *:cursor-default *:items-center *:gap-2 *:rounded-md *:px-2 *:py-1.5 *:outline-none *:select-none *:data-highlighted:bg-accent [&_svg]:size-4">
                      <Menu.Item onClick={() => setActive({task,operation:'trial'})}><FlaskConical />试运行</Menu.Item>
                      {task.enabled && <Menu.Item onClick={() => setActive({task,operation:'toggle'})}><Pause />暂停</Menu.Item>}
                      <Menu.Item className="text-destructive" onClick={() => setActive({task,operation:'delete'})}><Trash2 />删除</Menu.Item>
                    </Menu.Group>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </ItemActions>
        </Item>)}
      </ItemGroup> : null}
    </CardContent>
    {active && (active.operation === 'edit' ? <TaskEditor task={active.task} onClose={close} />
      : active.operation === 'history' ? <HistoryDialog task={active.task} onClose={close} onOpenChat={onOpenChat} />
        : <ConfirmTask task={active.task} operation={active.operation} onClose={close} onOpenChat={onOpenChat} />)}
  </Card>
}
