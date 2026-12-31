import { useCallback, useState } from 'react'
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, Inbox, MessageCirclePlus, RefreshCw } from 'lucide-react'
import type { Bar, Block, Run, Study, TileDraft, WidgetSnapshot, WidgetSpec } from '@stockllm/contracts'
import { request } from '@/api'
import { runPath } from '@/hooks/use-run-stream'
import { metricFormat } from '@/lib/format'
import { formatDataTime } from '@/lib/date'
import { cn } from '@/lib/utils'
import { PriceChart } from '@/components/PriceChart'
import type { FollowUp } from '@/components/chat/Composer'
import { Citations, type Sources } from '@/components/chat/Evidence'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { isPersonal, tileLabel } from './catalog'
import { useChangeBoard } from './use-board'

function Quote({bars}: {bars:Bar[]}) {
  const last = bars.at(-1)
  if (!last) return null
  const previous = bars.at(-2)
  const change = previous && previous.close > 0 ? 100 * (last.close / previous.close - 1) : undefined
  const low = Math.min(...bars.map(item => item.close))
  const high = Math.max(...bars.map(item => item.close))
  const points = bars.map((bar,index) => `${100*index/Math.max(1,bars.length-1)},${high === low ? 20 : 37-34*(bar.close-low)/(high-low)}`).join(' ')
  return <div className="@container flex h-full min-h-0 flex-col justify-center gap-1">
    <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
      <strong className="text-[clamp(0.75rem,18cqi,1.25rem)] font-semibold" title="收盘价（元）">{last.close.toFixed(2)}</strong>
      {change !== undefined && <span className="text-xs text-muted-foreground" title={`较上一条收盘记录（${previous?.date}）`}>
        {change > 0 ? '+' : ''}{change.toFixed(2)}%
      </span>}
    </div>
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="max-h-32 min-h-4 w-full flex-1 text-chart-2"
      role="img" aria-label={`收盘走势，最低 ${low} 元，最高 ${high} 元`}>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
    </svg>
  </div>
}

function rowsContent(data: WidgetSnapshot, spec: WidgetSpec, compact:boolean) {
  const financials = spec.kind === 'financials'
  const rows = data.rows ?? []
  if (!rows.length) return <p className="text-sm text-muted-foreground">暂无可展示的记录</p>
  const scale = Math.max(...rows.map(row => Math.abs(row.value ?? 0))) || 1
  const signed = rows.some(row => row.value != null && row.value < 0)
  const common = compact && financials && rows.length > 1 && rows.every(row => row.detail === rows[0].detail)
  return <>
    {common && <p className="mb-1 truncate text-xs text-muted-foreground">{rows[0].detail}</p>}
    <ul className={compact ? 'flex min-w-0 flex-col gap-1.5' : 'flex min-w-0 flex-col gap-3'}>
    {rows.map((row,index) => {
      const href = row.chat_id && row.run_id ? `#chat/${runPath(row.chat_id, row.run_id)}`
        : row.url && /^https?:\/\//i.test(row.url) ? row.url : undefined
      const value = row.value
      const { unit, format } = metricFormat(spec.metric ?? 'operating_cash_flow', row.unit ?? '')
      const formatted = value == null ? '缺失' : format(value) + unit
      return <li key={index} className={compact ? 'flex min-w-0 flex-col gap-0.5 text-xs' : 'flex min-w-0 flex-col gap-1 text-sm'}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-2">
          {href ? <a href={href} target={row.url ? '_blank' : undefined} rel="noopener noreferrer"
            className="inline-flex min-w-0 items-start gap-1 hover:underline">
            <span className="line-clamp-2 wrap-anywhere">{row.label}</span><ArrowUpRight className="size-4 shrink-0" />
          </a> : <span className="truncate" title={row.label}>{row.label}</span>}
          {financials && <span className="tabular-nums" title={`${value ?? '缺失'} ${row.unit ?? ''}`}>{formatted}</span>}
        </div>
        {!common && <span className="truncate text-xs text-muted-foreground" title={row.detail}>{row.run_id ? formatDataTime(row.detail) : row.detail}</span>}
        {financials && value != null && <div className="relative h-1.5 overflow-hidden rounded-full bg-muted">
          {signed && <div className="absolute left-1/2 h-full border-l border-foreground/60" />}
          <div className={value < 0 ? 'absolute right-1/2 h-full bg-chart-5' : 'absolute h-full bg-chart-2'}
            style={{left:signed && value >= 0 ? '50%' : undefined,width:`${Math.abs(value)/scale*(signed ? 50 : 100)}%`}} />
        </div>}
      </li>
    })}
    </ul>
  </>
}

function CandleView({bars,expanded,onRangeChange}:{
  bars:Bar[]
  expanded:boolean
  onRangeChange?:(from:string,to:string) => void
}) {
  const [point,setPoint] = useState<Bar>()
  const current = point ?? bars[bars.length-1]
  return <div className="flex h-full min-h-0 flex-col gap-2">
    {expanded && <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
      <span className="text-muted-foreground">{current.date}</span>
      <span>开 {current.open.toFixed(2)}</span><span>高 {current.high.toFixed(2)}</span>
      <span>低 {current.low.toFixed(2)}</span><span>收 {current.close.toFixed(2)}</span>
      <span>成交量 {current.volume.toLocaleString('zh-CN')}</span>
    </div>}
    <div className="min-h-0 flex-1">
      <PriceChart data={bars} compact onRangeChange={onRangeChange} onPointChange={expanded ? setPoint : undefined} />
    </div>
  </div>
}

const widgetKey = (spec:WidgetSpec) => ['widget-data',spec]

export function useWidgetRefresh(spec:WidgetSpec) {
  const client = useQueryClient()
  const filters = {queryKey:widgetKey(spec),exact:true}
  const refreshing = useIsFetching(filters) > 0
  return {refreshing,refresh:() => void client.refetchQueries(filters)}
}

export function WidgetRefresh({tile}:{tile:TileDraft}) {
  const {refreshing,refresh} = useWidgetRefresh(tile.spec)
  return <Button size="icon-xs" variant="ghost" aria-label={`刷新${tileLabel(tile)}`} title="刷新数据"
    disabled={refreshing} onClick={refresh}>
    {refreshing ? <Spinner /> : <RefreshCw />}
  </Button>
}

export function WidgetContent({tile,snapshot,expanded=false,onRangeChange}: {
  tile:TileDraft
  snapshot?:WidgetSnapshot
  expanded?:boolean
  onRangeChange?:(from:string,to:string) => void
}) {
  const {spec} = tile
  const query = useQuery({
    queryKey:widgetKey(spec),
    queryFn:({signal}) => request<WidgetSnapshot>('/api/v1/board/data',{method:'POST',signal,body:JSON.stringify(spec)},95000),
    enabled:!snapshot,refetchInterval:snapshot ? false : isPersonal(spec) ? 60000 : 300000,
    staleTime:30000,retry:false,networkMode:'always',
  })
  const data = snapshot ?? query.data
  if (!data) return query.error ? <div className="flex flex-col items-start gap-1 overflow-y-auto text-xs text-muted-foreground">
    {query.error.message}<Button size="xs" variant="outline" onClick={() => void query.refetch()}>重试</Button>
  </div> : <Spinner className="m-auto" />
  const source = data.source
  return <>
    <div className="min-h-0 min-w-0 flex-1 overflow-auto">
      {data.bars?.length ? spec.kind === 'candles'
        ? <CandleView bars={data.bars} expanded={expanded} onRangeChange={onRangeChange} /> : <Quote bars={data.bars} />
        : rowsContent(data,spec,!expanded && tile.height === 1)}
    </div>
    <div className={cn('text-xs text-muted-foreground',expanded ? 'wrap-anywhere' : 'truncate pr-5')}
      title={`${source} · ${formatDataTime(data.fetched_at)} ${data.warning ?? ''}`}>
      {!snapshot && query.error && <span className="text-destructive" title={query.error.message}>刷新失败，保留上次数据 · </span>}
      {data.warning && `${data.warning} · `}
      {expanded ? `${source} · 截至 ${data.as_of} · 读取于 ${formatDataTime(data.fetched_at)}`
        : tile.width === 1 ? isPersonal(spec) ? '工作台' : data.as_of.slice(5) : <>
          {isPersonal(spec) ? formatDataTime(data.fetched_at) : data.as_of}
          {!isPersonal(spec) && spec.data_mode === 'live' && ` · ${data.source}`}
        </>}
    </div>
  </>
}

export function SaveWidget({tile}: {tile:TileDraft}) {
  const save = useChangeBoard(tile)
  return <div className="flex flex-wrap items-center gap-1">
    {save.isSuccess ? <>
      <span role="status" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Check aria-hidden="true" className="size-3" />已存入抽屉
      </span>
      <a className={buttonVariants({variant:'link',size:'xs'})} href="#board">打开看板</a>
    </> : <Button variant="ghost" size="xs" disabled={save.pending} onClick={() => save.mutate({tile})}
      title="保存查询配置，看板使用默认数据源刷新，对话保留当前快照">
      <Inbox data-icon="inline-start" />存入抽屉
    </Button>}
    {save.error && <span role="alert" className="text-xs text-destructive">{save.error.message}</span>}
  </div>
}

export function ChatWidget({block,run,ask,sources}: {
  block:Extract<Block,{type:'widget'}>
  run:Run
  ask:(value:FollowUp) => void
  sources:Sources
}) {
  const {tile,snapshot,evidence_ids:ids} = block
  const [range,setRange] = useState<Study['source_range']>()
  const onRangeChange = useCallback((from:string,to:string) => setRange({from,to}),[])
  const label = tileLabel(tile)
  const interval = range && snapshot.bars && (range.from > snapshot.bars[0].date || range.to < snapshot.bars[snapshot.bars.length-1].date)
    ? range : undefined
  return <Card size="sm">
    <CardHeader className="flex flex-wrap items-center gap-2">
      <CardTitle className="mr-auto">{label} {ids && <Citations ids={ids} sources={sources} />}</CardTitle>
      {ids?.length && ids.every(id => sources.evidence.has(id)) && <Button variant="ghost" size="xs" onClick={() => ask({
        run,codes:tile.spec.codes,evidenceIds:ids,range:interval,
        selection:interval ? `${label}（${interval.from} 至 ${interval.to}）` : label,
      })}><MessageCirclePlus data-icon="inline-start" />{interval ? '追问可见区间' : '追问磁贴'}</Button>}
      <SaveWidget tile={tile} />
    </CardHeader>
    <CardContent className="flex min-w-0 flex-col gap-2" style={{height:Math.max(tile.spec.kind === 'candles' ? 290 : 160,tile.height*140)}}>
      <WidgetContent tile={tile} snapshot={snapshot} expanded onRangeChange={onRangeChange} />
    </CardContent>
  </Card>
}
