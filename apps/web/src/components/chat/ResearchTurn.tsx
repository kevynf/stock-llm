import { lazy, memo, useMemo, useState, type ReactNode } from 'react'
import { AsyncContent } from '@/components/AsyncContent'
import { StockLLMIcon } from '@/components/StockLLMIcon'
import { useDocuments } from '@/hooks/use-documents'
import { Activity, CalendarClock, Check, CircleAlert, FileText, MessageCirclePlus, Wrench } from 'lucide-react'
import type { Bar, Block, Run, RunEvent } from '@stockllm/contracts'
import { isActive, runLabel, runPath, useRunStream } from '@/hooks/use-run-stream'
import { formatDataTime } from '@/lib/date'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Attachment, AttachmentContent, AttachmentDescription, AttachmentGroup, AttachmentMedia, AttachmentTitle } from '@/components/ui/attachment'
import { Badge } from '@/components/ui/badge'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Marker, MarkerContent } from '@/components/ui/marker'
import { Message, MessageContent, MessageFooter, MessageHeader } from '@/components/ui/message'
import { MessageScrollerItem } from '@/components/ui/message-scroller'
import { Spinner } from '@/components/ui/spinner'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import type { FollowUp } from './Composer'
import { DecisionCard, type TrialProps } from './DecisionCard'
import { CalculationResults, Citations, evidenceById, EvidenceSheet, SourceList, type Sources } from './Evidence'
import { Metrics, ResearchChart } from './ResearchData'
import { RunReview } from './RunReview'
import { ChatWidget } from '@/components/widgets/WidgetContent'
import { outputBudget } from '@/lib/study'

const MarkdownMessage = lazy(() => import('@/components/MarkdownMessage'))
const ResearchTable = lazy(() => import('./ResearchTable'))

type TurnProps = TrialProps & { run: Run; ask: (value: FollowUp) => void; onOpenChat: (id: string) => void }

function RunTrace({ run, reconnecting }: { run: Run; reconnecting: boolean }) {
  const events = useMemo(() => {
    const steps = new Map<string | number, RunEvent>()
    for (const event of run.events) {
      if (event.type !== 'tool' && event.type !== 'stage') continue
      const key = event.tool_id ?? event.sequence
      steps.set(key, { ...event, text: event.text || steps.get(key)?.text })
    }
    return [...steps.values()]
  }, [run.events])
  const active = isActive(run)
  const warning = run.status === 'failed' || run.issue === 'partial'
  const state = warning ? 'error' : active ? 'running' : undefined
  const last = events.at(-1)?.text
  const title = reconnecting ? '连接中断，正在恢复…' : active && last ? last : runLabel(run)
  return <TraceCollapsible>
    <TraceCollapsibleTrigger>
      <TraceLine status={state}>
        <TraceIcon>{active ? <Spinner /> : warning ? <CircleAlert /> : run.status === 'complete' ? <Check /> : <Activity />}</TraceIcon>
        <TraceTitle title={title}>{title}</TraceTitle>
        {!!events.length && <TraceDescription>{events.length} 步</TraceDescription>}
      </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent>
      <Trace>
        {events.map(event => <TraceLine key={event.sequence} status={event.state === 'failed' ? 'error' : active && event.state === 'running' ? 'running' : undefined}>
          <TraceIcon>{event.type === 'tool' ? <Wrench /> : <Activity />}</TraceIcon>
          <TraceTitle title={event.text}>{event.text || event.tool_id || '研究步骤'}</TraceTitle>
          {event.state && <TraceDescription>{event.state === 'failed' ? '失败' : event.state === 'complete' ? '完成' : active ? '运行中' : '已结束'}</TraceDescription>}
        </TraceLine>)}
      </Trace>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs wrap-anywhere">
        <dt>Run ID</dt><dd>{run.id}</dd>
        <dt>开始</dt><dd>{formatDataTime(run.created_at)}</dd>
        {run.scheduled_at && <><dt>计划时间</dt><dd>{formatDataTime(run.scheduled_at)}</dd></>}
        {run.catch_up_from && <><dt>补跑起点</dt><dd>{formatDataTime(run.catch_up_from)}</dd></>}
        {run.finished_at && <><dt>结束</dt><dd>{formatDataTime(run.finished_at)}</dd></>}
        {run.model && <><dt>模型</dt><dd>{run.model}</dd></>}
        {run.usage && <><dt>Token</dt><dd>输入 {run.usage.input} · 输出 {run.usage.output}</dd></>}
        {run.max_output_tokens !== undefined && <><dt>总输出上限</dt><dd>{outputBudget(run)}</dd></>}
        {run.skill && <><dt>Skill</dt><dd>{run.skill}</dd></>}
        <dt>上下文</dt><dd>{[run.use_memory && '偏好', run.use_knowledge && '知识库', run.use_mcp && 'MCP'].filter(Boolean).join('、') || '无额外授权'}</dd>
        {!!run.revision && <><dt>任务版本</dt><dd>{run.revision}</dd></>}
      </dl>
    </TraceCollapsibleContent>
  </TraceCollapsible>
}

function Documents({ ids }: { ids: string[] }) {
  const query = useDocuments()
  return <AttachmentGroup className="max-w-full self-end">
    {ids.map(id => {
      const item = query.data?.find(doc => doc.id === id)
      return <Attachment key={id} size="xs" state={query.isPending ? 'processing' : item ? 'done' : 'error'}>
        <AttachmentMedia variant="icon"><FileText /></AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle title={item?.title}>{item?.title ?? (query.isPending ? '读取资料…' : '资料已不可用')}</AttachmentTitle>
          {item && <AttachmentDescription>{item.version} · {item.pages} 页</AttachmentDescription>}
        </AttachmentContent>
      </Attachment>
    })}
  </AttachmentGroup>
}

function validBars(points?:Bar[]) {
  return Array.isArray(points) && points.length > 0 && points.every((bar,index) =>
    bar && typeof bar.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bar.date)
    && Number.isFinite(Date.parse(bar.date)) && (!index || points[index-1].date < bar.date)
    && [bar.open,bar.high,bar.low,bar.close,bar.volume].every(Number.isFinite))
}

function validBlock(block: Block) {
  if (!block || typeof block !== 'object' || ('version' in block && block.version !== 1)) return false
  const strings = (values: string[]) => Array.isArray(values) && values.every(value => typeof value === 'string')
  switch (block.type) {
    case 'text':
    case 'notice':
      return typeof block.text === 'string'
    case 'review':
      return typeof block.changed === 'boolean' && (block.previous_run_id === undefined ||
        (/^[\da-f-]{36}$/i.test(block.previous_run_id) && Number.isInteger(block.added) && Number.isInteger(block.removed)))
    case 'widget': {
      const {tile,snapshot} = block
      if (block.evidence_ids !== undefined && !strings(block.evidence_ids)) return false
      if (!tile?.spec || !snapshot || !strings(tile.spec.codes) || !tile.spec.codes.length ||
        !strings([snapshot.source,snapshot.as_of,snapshot.fetched_at,tile.title ?? '',snapshot.warning ?? '']) ||
        !Number.isInteger(tile.height) || tile.height < 1 || tile.height > 4 ||
        !Number.isInteger(tile.width) || tile.width < 1 || tile.width > 6 ||
        tile.spec.data_mode !== 'live') return false
      if (tile.spec.kind === 'quote' || tile.spec.kind === 'candles') return validBars(snapshot.bars)
      return ['financials','disclosures'].includes(tile.spec.kind) && !snapshot.bars
        && Array.isArray(snapshot.rows) && snapshot.rows.every(row => row && strings([row.label,row.detail,row.url ?? '',row.unit ?? ''])
          && (row.value == null || Number.isFinite(row.value)))
    }
    case 'metric':
      return typeof block.label === 'string' && typeof block.unit === 'string' && strings(block.evidence_ids)
        && (block.value === null || Number.isFinite(block.value))
    case 'evidence':
      return block.evidence && [block.evidence.id, block.evidence.title, block.evidence.source, block.evidence.text].every(value => typeof value === 'string')
    case 'table':
      return typeof block.title === 'string' && Array.isArray(block.columns) && Array.isArray(block.rows)
        && block.columns.every(column => column && strings([column.key, column.label, column.unit]))
        && block.rows.every(row => row && strings([row.code, row.name, row.period]) && row.values && strings(row.evidence_ids))
    case 'chart':
      return strings([block.title, block.code]) && strings(block.evidence_ids) && validBars(block.points)
    case 'automation':
      return block.draft && strings([block.draft.name, block.draft.prompt, block.draft.time]) && strings(block.draft.codes)
        && ['manual', 'daily', 'weekly', 'trading_day', 'disclosure'].includes(block.draft.trigger)
        && block.draft.data_mode === 'live'
    case 'memory':
      return typeof block.content === 'string'
    default:
      return false
  }
}

function Blocks({ run, ask, onOpenChat, trial }: TurnProps) {
  const [selectedId, setSelectedId] = useState<string>()
  const blocks = useMemo(() => run.blocks.map(block => validBlock(block) ? block : null), [run.blocks])
  const sources: Sources = {
    evidence: useMemo(() => evidenceById(blocks), [blocks]),
    show: source => setSelectedId(source.id),
  }
  const selected = selectedId && sources.evidence.get(selectedId)
  const elements: ReactNode[] = []
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]
    if (!block) {
      elements.push(<Alert key={index}><AlertTitle>此结果暂时无法显示</AlertTitle><AlertDescription>数据不完整或版本不兼容，请查看文字和原始依据。</AlertDescription></Alert>)
      continue
    }
    switch (block.type) {
      case 'text':
        if (/<system>/i.test(block.text)) {
          elements.push(<Alert key={index}><CircleAlert /><AlertDescription>这条回答混入了模型内部内容，已隐藏正文。仍可查看原始来源。</AlertDescription></Alert>)
          break
        }
        elements.push(<Bubble variant="ghost" className="w-full" key={index}>
          <BubbleContent className="w-full">
            <AsyncContent fallback={<Skeleton className="h-6 w-2/3" />}
              unavailable={<p className="whitespace-pre-wrap wrap-anywhere">{block.text}</p>}>
              <MarkdownMessage content={block.text} allowImages={false}
                citation={id => <Citations inline ids={[id]} sources={sources} />}
                references={!isActive(run) ? (ids,hasTable) => <CalculationResults ids={ids} hasTable={hasTable} sources={sources} /> : undefined} />
            </AsyncContent>
          </BubbleContent>
        </Bubble>)
        break
      case 'notice':
        elements.push(<Alert key={index}><CircleAlert /><AlertDescription>{block.text}</AlertDescription></Alert>)
        break
      case 'review':
        elements.push(<RunReview key={index} run={run} review={block} onOpenChat={onOpenChat} />)
        break
      case 'widget':
        elements.push(<ChatWidget key={index} block={block} run={run} ask={ask} sources={sources} />)
        break
      case 'table':
        elements.push(<AsyncContent key={index} fallback={<Skeleton className="h-64 w-full" />}>
          <ResearchTable block={block} run={run} sources={sources} ask={ask} />
        </AsyncContent>)
        break
      case 'chart':
        elements.push(<ResearchChart key={index} block={block} run={run} sources={sources} ask={ask} />)
        break
      case 'metric': {
        const start = index
        const metrics = [block]
        while (blocks[index + 1]?.type === 'metric') metrics.push(blocks[++index] as typeof block)
        elements.push(<Metrics key={start} blocks={metrics} sources={sources} run={run} ask={ask} />)
        break
      }
      case 'automation':
      case 'memory':
        elements.push(<DecisionCard key={index} block={block} run={run} onOpenChat={onOpenChat} trial={trial} />)
    }
  }
  return <>
    {elements}
    <SourceList sources={sources} />
    {selected && <EvidenceSheet source={selected} evidence={sources.evidence} runId={run.id} onClose={() => setSelectedId(undefined)} />}
  </>
}

export const ResearchTurn = memo(function ResearchTurn({ run, ask, onOpenChat, trial, draftId }: TurnProps & { draftId?: string }) {
  const reconnecting = useRunStream(run)
  const backToDraft = draftId && <Button size="xs" variant="outline" onClick={() => onOpenChat(runPath(run.chat_id, draftId))}>
    <CalendarClock data-icon="inline-start" />返回草稿
  </Button>
  return <>
    <MessageScrollerItem messageId={run.id} scrollAnchor>
      {run.trial || run.automation_id ? <Marker variant="separator">
        <MarkerContent>{run.trial ? '自动化试跑' : '自动化研究'} · {formatDataTime(run.created_at)}</MarkerContent>
      </Marker> : <Message align="end">
        <MessageContent>
          {!!run.document_ids?.length && <Documents ids={run.document_ids} />}
          <Bubble align="end" variant="secondary"><BubbleContent className="whitespace-pre-wrap wrap-anywhere">{run.prompt}</BubbleContent></Bubble>
        </MessageContent>
      </Message>}
    </MessageScrollerItem>
    <MessageScrollerItem messageId={`${run.id}-result`}>
      <Message>
        <MessageContent className="gap-3">
          <MessageHeader className="flex-wrap gap-2 px-0">
            <StockLLMIcon aria-hidden="true" className="size-4 shrink-0" />
            <span>StockLLM</span>
            <span>{formatDataTime(run.created_at)}</span>
            {run.data_mode !== 'live' && <Badge variant="secondary">已停用来源 · 不可用于研究</Badge>}
            {run.as_of && <Badge variant="outline">截至 {run.as_of}</Badge>}
            {run.trial && <Badge variant="outline">总输出上限 {outputBudget(run)}</Badge>}
            {backToDraft}
          </MessageHeader>
          {(run.trial || run.automation_id) && !!run.codes.length && <p className="text-xs text-muted-foreground wrap-anywhere">
            {run.watchlist ? '运行时自选股' : '指定公司'} · {run.codes.length} 家 · {run.codes.join('、')}
          </p>}
          <RunTrace run={run} reconnecting={reconnecting} />
          <Blocks run={run} ask={ask} onOpenChat={onOpenChat} trial={trial} />
          {run.error && <Alert variant="destructive"><AlertTitle>研究未能完成</AlertTitle><AlertDescription>{run.error}</AlertDescription></Alert>}
          {!isActive(run) && run.status !== 'waiting' && <MessageFooter className="flex-wrap gap-1 px-0">
            <Button size="xs" variant="ghost" onClick={() => ask({ run, codes: run.codes, selection: `“${run.prompt}”的研究结果` })}>
              <MessageCirclePlus data-icon="inline-start" />继续追问
            </Button>
            {run.status === 'complete' && !run.decision && !run.automation_id && !run.trial && <Button size="xs" variant="ghost" onClick={() => ask({
              run, codes: run.codes, selection: '本次研究', intent: 'automation',
            })}><CalendarClock data-icon="inline-start" />设为自动化</Button>}
          </MessageFooter>}
        </MessageContent>
      </Message>
    </MessageScrollerItem>
  </>
})
