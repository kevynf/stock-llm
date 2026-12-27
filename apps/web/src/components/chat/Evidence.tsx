import { ArrowUpRight, BookOpen, ChevronRight, FileText } from 'lucide-react'
import type { Block, Evidence } from '@stockllm/contracts'
import { DocumentPage } from '@/components/library/DocumentPage'
import { formatDataTime } from '@/lib/date'
import { Button } from '@/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'

export type Sources = { evidence: ReturnType<typeof evidenceById>; show: (source: Evidence) => void }

export function evidenceById(blocks: (Block | null)[]) {
  const evidence = new Map<string, Evidence & { ordinal: number }>()
  for (const block of blocks) {
    if (block?.type !== 'evidence' || !block.evidence?.id) continue
    const source = block.evidence
    const ordinal = evidence.get(source.id)?.ordinal ?? evidence.size + 1
    evidence.set(source.id, { ...source, ordinal })
  }
  return evidence
}

export function Citations({ ids, sources }: { ids: string[]; sources: Sources }) {
  const items = [...new Set(ids)]
  return <span className="inline-flex max-w-full flex-wrap items-center gap-1 align-middle">
    {items.map(id => {
      const source = sources.evidence.get(id)
      if (!source) return <span key={id} className="text-xs text-muted-foreground">来源不可用</span>
      const page = source.page ? `第 ${source.page} 页` : ''
      return <HoverCard key={id}>
        <HoverCardTrigger
          render={<Button type="button" variant="secondary" size="xs" />}
          delay={150}
          aria-label={[`查看来源 ${source.ordinal}`, source.title, page].filter(Boolean).join(' · ')}
          onClick={() => sources.show(source)}
        >
          {source.ordinal}
        </HoverCardTrigger>
        <HoverCardContent className="flex max-w-[85vw] flex-col gap-1 wrap-anywhere">
          <span className="font-medium">{source.title}</span>
          <span className="text-xs text-muted-foreground">{[source.source, page].filter(Boolean).join(' · ')}</span>
          <p className="line-clamp-4">{source.text}</p>
        </HoverCardContent>
      </HoverCard>
    })}
  </span>
}

export function SourceList({ sources }: { sources: Sources }) {
  if (!sources.evidence.size) return null
  return <TraceCollapsible>
    <TraceCollapsibleTrigger>
      <TraceLine><TraceIcon><BookOpen /></TraceIcon><TraceTitle>查看 {sources.evidence.size} 项来源</TraceTitle></TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent>
      <Trace>
        <ol className="grid min-w-0 list-decimal gap-2 pl-7 text-sm marker:text-muted-foreground">
          {Array.from(sources.evidence.values()).map(source => <li key={source.id} className="min-w-0">
            <button
              type="button"
              className="inline-flex max-w-full align-middle text-left"
              aria-label={`查看原文 ${source.title}${source.page ? ` 第 ${source.page} 页` : ''}`}
              onClick={() => sources.show(source)}
            >
              <TraceLine>
                <TraceIcon><FileText /></TraceIcon>
                <TraceTitle title={source.title}>{source.title}{source.page ? ` · 第 ${source.page} 页` : ''} · {source.source}</TraceTitle>
                <TraceIcon><ChevronRight /></TraceIcon>
              </TraceLine>
            </button>
          </li>)}
        </ol>
      </Trace>
    </TraceCollapsibleContent>
  </TraceCollapsible>
}

export function EvidenceSheet({ source, onClose }: { source: Evidence; onClose: () => void }) {
  const url = source.url && /^https?:\/\//i.test(source.url) ? source.url : undefined
  const details = [
    ['证券代码', source.code], ['报告期', source.period], ['版本', source.version], ['引用页', source.page],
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
        {!!details.length && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {details.map(([label, value]) => <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt><dd>{value}</dd>
          </div>)}
        </dl>}
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">引用快照</h3>
          <p className="whitespace-pre-wrap leading-6">{source.text || '此来源未提供文字片段。'}</p>
          {url && <a className="inline-flex w-fit items-center gap-1 underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={url}>打开原始来源<ArrowUpRight className="size-4" /></a>}
        </section>
        {source.document_id && <DocumentPage key={source.id} initial={{
          id: source.document_id, title: source.title, page: source.page ?? 1, version: source.version, text: source.text,
        }} />}
      </div>
    </SheetContent>
  </Sheet>
}
