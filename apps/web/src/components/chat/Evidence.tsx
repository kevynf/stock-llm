import { lazy, type ReactNode } from 'react'
import { ArrowUpRight, BookOpen, Calculator, ChevronRight, FileText } from 'lucide-react'
import type { Block, Evidence } from '@stockllm/contracts'
import { AsyncContent } from '@/components/AsyncContent'
import { Skeleton } from '@/components/ui/skeleton'
import { useMutation } from '@tanstack/react-query'
import { request } from '@/api'
import { DocumentPage } from '@/components/library/DocumentPage'
import { formatDataTime } from '@/lib/date'
import { Button } from '@/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { calculationRecord, evidencePreview, resultGroups, type CalculationRecord } from './calculation'

const ScriptTable = lazy(async () => ({default:(await import('./ResearchTable')).ScriptTable}))

type Source = Evidence & { ordinal:number; calculation?:CalculationRecord | null }
export type Sources = { evidence: Map<string,Source>; show: (source: Source) => void }

export function evidenceById(blocks: (Block | null)[]) {
  const evidence = new Map<string, Source>()
  for (const block of blocks) {
    if (block?.type !== 'evidence' || !block.evidence?.id) continue
    const source = block.evidence
    const ordinal = evidence.get(source.id)?.ordinal ?? evidence.size + 1
    evidence.set(source.id, { ...source, ordinal, calculation:calculationRecord(source) })
  }
  return evidence
}

export function Citations({ ids, sources, inline = false }: { ids: string[]; sources: Sources; inline?: boolean }) {
  const items = [...new Set(ids)]
  const Wrapper = inline ? 'sup' : 'span'
  return <Wrapper className={inline ? 'static mx-0.5 inline-flex gap-0.5 align-super leading-none' : 'inline-flex max-w-full flex-wrap items-center gap-1 align-middle'}>
    {items.map(id => {
      const source = sources.evidence.get(id)
      if (!source) return <span key={id} className="text-xs text-muted-foreground">来源不可用</span>
      const page = source.page ? `第 ${source.page} 页` : ''
      return <HoverCard key={id}>
        <HoverCardTrigger
          render={<Button type="button" variant="secondary" size="xs"
            className="h-4.5 min-w-4.5 rounded-full px-1 text-[11px] leading-none tabular-nums" />}
          delay={150}
          aria-label={[`查看来源 ${source.ordinal}`, source.title, page].filter(Boolean).join(' · ')}
          onClick={() => sources.show(source)}
        >
          {source.ordinal}
        </HoverCardTrigger>
        <HoverCardContent className="flex max-w-[85vw] flex-col gap-1 wrap-anywhere">
          <span className="font-medium">{source.title}</span>
          <span className="text-xs text-muted-foreground">{[source.source, page].filter(Boolean).join(' · ')}</span>
          <p className="line-clamp-4">{evidencePreview(source)}</p>
        </HoverCardContent>
      </HoverCard>
    })}
  </Wrapper>
}

export function SourceList({ sources }: { sources: Sources }) {
  if (!sources.evidence.size) return null
  return <TraceCollapsible>
    <TraceCollapsibleTrigger>
      <TraceLine>
        <TraceIcon><BookOpen /></TraceIcon>
        <TraceTitle>查看来源</TraceTitle>
        <TraceDescription>{sources.evidence.size} 项</TraceDescription>
      </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent>
      <Trace>
        <ol className="grid min-w-0 list-decimal gap-2 pl-7 text-sm marker:text-muted-foreground">
          {Array.from(sources.evidence.values()).map(source => <li key={source.id} className="min-w-0">
            <button
              type="button"
              className="inline-flex max-w-full align-middle text-left"
              aria-label={source.calculation
                ? `查看计算依据，来源 ${source.ordinal}`
                : `查看原文 ${source.title}${source.page ? ` 第 ${source.page} 页` : ''}`}
              onClick={() => sources.show(source)}
            >
              <TraceLine>
                <TraceIcon>{source.calculation ? <Calculator /> : <FileText />}</TraceIcon>
                <span className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <TraceTitle title={source.title}>{source.title}</TraceTitle>
                    {!!source.page && <TraceDescription>第 {source.page} 页</TraceDescription>}
                  </span>
                  <TraceDescription className="min-w-0 shrink truncate text-xs sm:max-w-72" title={source.source}>
                    {source.calculation ? evidencePreview(source) : source.source}
                  </TraceDescription>
                </span>
                <TraceIcon><ChevronRight /></TraceIcon>
              </TraceLine>
            </button>
          </li>)}
        </ol>
      </Trace>
    </TraceCollapsibleContent>
  </TraceCollapsible>
}

function WindowDetails({entry}:{entry:CalculationRecord}) {
  const windows = entry.windows
  if (!Array.isArray(windows) || !windows.length) return null
  return <details className="text-sm">
    <summary className="cursor-pointer text-muted-foreground">窗口范围与排除日期</summary>
    {windows.map((item,i)=>{
      if (!item || !Array.isArray(item.excluded) || ![item.eligible,item.before,item.after,item.days,item.available].every(Number.isSafeInteger)) return null
      return <div key={i} className="mt-2 flex flex-col gap-1">
        <p>{String(item.code ?? '')}　{String(item.start ?? '—')} 至 {String(item.end ?? '—')}
          {!!entry.window && Array.isArray(entry.windowReads) && (entry.windowReads.includes(item.code)
            ? ' · 已读取窗口行' : ' · 未读取窗口行')}
        </p>
        <p>请求 {item.days} 天，取得 {item.available} 天，满足前 {item.before} 天、后 {item.after} 天要求的有 {item.eligible} 天。</p>
        {item.excluded.map((day:{date:string;reason:string},j:number)=><p key={j}>{String(day?.date)}　{String(day?.reason)}</p>)}
      </div>
    })}
  </details>
}

function ResultTable({entry,children}:{entry:CalculationRecord;children?:ReactNode}) {
  return entry.table && <AsyncContent fallback={<Skeleton className="h-36 w-full" />}>
    <ScriptTable result={entry.table}>{children}</ScriptTable>
  </AsyncContent>
}

export function CalculationResults({sources,ids,hasTable}:{sources:Sources;ids:string[];hasTable:boolean}) {
  const all = [...sources.evidence.values()].filter(item=>item.calculation)
  const cited = all.filter(item=>ids.includes(item.id))
  const visible = cited.length || all.length !== 1 ? cited : all
  return visible.map(source=>{
    const entry = source.calculation!
    if (entry.table && !hasTable && cited.length) return <ResultTable key={source.id} entry={entry}>
      <Citations ids={[source.id]} sources={sources} />
    </ResultTable>
    return <Button key={source.id} variant="outline" size="sm" className="self-start" onClick={()=>sources.show(source)}>
      <Calculator data-icon="inline-start" />{cited.length ? '查看计算依据' : '查看本轮计算'}
      {visible.length > 1 && <span className="ml-1 text-muted-foreground">来源 {source.ordinal}</span>}
    </Button>
  })
}

function Calculation({source,runId,evidence}:{source:Source;runId:string;evidence:Sources['evidence']}) {
  const replay = useMutation({mutationFn:()=>request<{matches:boolean;result:unknown}>(
    '/api/v1/runs/'+runId+'/replay',{method:'POST',body:JSON.stringify({source:source.id})})})
  const entry = source.calculation
  if (!entry) return <p>计算记录无法读取</p>
  const groups = resultGroups(entry)
  const methods = Object.entries(entry.calls ?? {}).map(([name,count])=>name+' × '+count)
  const original = <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(entry.result,null,2)}</pre>
  return <>
    {Array.isArray(entry.omitted) && entry.omitted.length > 0 && <p role="status">未能保存为 JSON 的字段或索引：{entry.omitted.map(String).join('、')}</p>}
    {entry.table && <ResultTable entry={entry} />}
    {groups.map(group=><TraceCollapsible key={group.name}>
      <TraceCollapsibleTrigger>
        <TraceLine><TraceTitle>{group.name}</TraceTitle><TraceDescription>{group.rows.length} 条记录</TraceDescription></TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <AsyncContent fallback={<Skeleton className="h-36 w-full" />}><ScriptTable result={group} /></AsyncContent>
      </TraceCollapsibleContent>
    </TraceCollapsible>)}
    {!entry.table && !groups.length && original}
    <WindowDetails entry={entry} />
    <details className="text-sm"><summary className="cursor-pointer">脚本和输入</summary>
      <p className="my-2 text-xs text-muted-foreground">{entry.library && entry.library+' '+entry.version+' · '}{methods.join('、') || (entry.calls ? '未调用库函数' : '旧版计算记录')}</p>
      {entry.inputs?.map(input=><p key={input.dataset} className="my-2 text-xs">
        数据集 {input.dataset}　{input.references?.map(id=>evidence.get(id)?.title ?? '来源不可用').join('、')}
      </p>)}
      {Object.keys(entry.files ?? {}).length>0 && <p className="my-2 text-xs">文件 {Object.keys(entry.files ?? {}).join('、')}</p>}
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap text-xs">{entry.script}</pre>
    </details>
    {(entry.table || groups.length>0) && <details className="text-sm"><summary className="cursor-pointer">原始返回值</summary>{original}</details>}
    {entry.snapshot && <Button variant="outline" disabled={replay.isPending} onClick={()=>replay.mutate()}>用原始快照复跑</Button>}
    {replay.error && <p role="alert">{replay.error.message}</p>}
    {replay.data && <p role="status">{replay.data.matches ? '复跑结果与原记录一致' : '复跑结果与原记录不同'}</p>}
  </>
}

export function EvidenceSheet({ source, evidence, runId, onClose }: { source: Source; evidence:Sources['evidence']; runId:string; onClose: () => void }) {
  const url = source.url && /^https?:\/\//i.test(source.url) ? source.url : undefined
  const version = source.version && !/^[a-f\d]{64}$/i.test(source.version) ? source.version : undefined
  const details = [
    ['证券代码', source.code], ['报告期', source.period], ['版本', version], ['引用页', source.page],
    ['披露日期', source.published_at], ['更新日期', source.updated_at !== source.published_at ? source.updated_at : undefined],
    ['数据截至', source.as_of],
    ['采集时间', source.fetched_at && formatDataTime(source.fetched_at)],
  ].filter(([, value]) => value)
  return <Sheet open onOpenChange={open => { if (!open) onClose() }}>
    <SheetContent className="w-full data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
      <SheetHeader className="pr-12">
        <SheetTitle className="wrap-anywhere">{source.title}</SheetTitle>
        <SheetDescription className="wrap-anywhere">{source.source}</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-4 pb-6 wrap-anywhere">
        {details.length > 0 && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
          {details.map(([label, value]) => <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt><dd>{value}</dd>
          </div>)}
        </dl>}
        <section className="flex flex-col gap-2">
          {source.calculation !== undefined ? <Calculation key={runId+source.id} source={source} evidence={evidence} runId={runId} />
            : <><h3 className="font-medium">引用快照</h3><p className="whitespace-pre-wrap leading-6">{source.text || '此来源未提供文字片段。'}</p></>}
          {url && <a className="inline-flex w-fit items-center gap-1 underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={url}>打开原始来源<ArrowUpRight className="size-4" /></a>}
        </section>
        {source.document_id && <DocumentPage key={source.id} initial={{
          id: source.document_id, title: source.title, page: source.page ?? 1, version: source.version, text: source.text,
        }} />}
      </div>
    </SheetContent>
  </Sheet>
}
