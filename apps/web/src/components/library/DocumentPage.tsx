import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight } from 'lucide-react'
import type { DocumentInfo } from '@stockllm/contracts'
import { request } from '@/api'
import { formatDataDate } from '@/lib/date'
import { QueryState, type ManagementProps } from '@/components/management/Management'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

export type PageRef = { id: string; title: string; page: number; version?: string; text?: string }

export function DocumentPage({ initial, onOpenChat }: { initial: PageRef } & Partial<ManagementProps>) {
  const [page, setPage] = useState(initial.page)
  const query = useQuery({
    queryKey: ['document', initial.id, page],
    queryFn: ({ signal }) => request<{ document: DocumentInfo; text: string }>(
      `/api/v1/documents/${encodeURIComponent(initial.id)}?page=${page}`, { signal }),
    staleTime: 0,
    gcTime: 0,
  })
  const document = query.data?.document
  const chatId = document?.scope === 'chat' ? document.scope_id : undefined
  const text = query.data?.text ?? ''
  const excerpt = page === initial.page ? initial.text : undefined
  const index = excerpt ? text.indexOf(excerpt) : -1
  if (document && initial.version && document.version !== initial.version) return <Alert>
    <AlertTitle>文档版本已变化</AlertTitle>
    <AlertDescription>当前资料与所选版本不一致，请重新检索或核对已保存的引用。</AlertDescription>
  </Alert>
  return <section className="flex min-w-0 flex-col gap-3">
    {document && <p className="text-sm text-muted-foreground wrap-anywhere">
      {document.source} · {formatDataDate(document.published_at, '公开日期未知')} · 版本 {document.version}
    </p>}
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={page <= 1 || query.isPending} onClick={() => setPage(page - 1)}>上一页</Button>
      <span aria-live="polite" className="tabular-nums">第 {page} / {document?.pages ?? '…'} 页</span>
      <Button variant="outline" size="sm" disabled={!document || page >= document.pages} onClick={() => setPage(page + 1)}>下一页</Button>
      {onOpenChat && chatId && <Button size="sm" variant="outline" onClick={() => onOpenChat(chatId)}>
        打开关联对话<ArrowUpRight data-icon="inline-end" />
      </Button>}
    </div>
    <QueryState query={query} />
    {query.isSuccess && <p key={page} tabIndex={0} className="max-h-[55dvh] min-w-0 overflow-y-auto leading-6 whitespace-pre-wrap wrap-anywhere">
      {excerpt && index >= 0
        ? <>{text.slice(0,index)}<mark>{excerpt}</mark>{text.slice(index + excerpt.length)}</>
        : text || '此页无可提取文字。'}
    </p>}
  </section>
}
