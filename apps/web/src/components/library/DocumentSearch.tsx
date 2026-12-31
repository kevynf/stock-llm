import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText, Search } from 'lucide-react'
import { request } from '@/api'
import type { Evidence } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { QueryState } from '@/components/management/Management'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { formatDataDate, shanghaiToday } from '@/lib/date'
import { codePattern, ScopeFields, type Visibility } from './ScopeFields'
import type { PageRef } from './DocumentPage'

export function DocumentSearch({ onRead }: { onRead: (page: PageRef) => void }) {
  const [query, setQuery] = useState('')
  const [code, setCode] = useState('')
  const [date, setDate] = useState('')
  const [visibility, setVisibility] = useState<Visibility>({ scope: 'personal' })
  const [submitted, setSubmitted] = useState('')
  const invalid = Boolean(code && !codePattern.test(code))
  const params = new URLSearchParams({ q: query.trim() })
  if (date) params.set('as_of', date)
  if (code) params.set('code', code)
  if (visibility.scope_id) params.set(visibility.scope === 'chat' ? 'chat_id' : 'automation_id', visibility.scope_id)
  const current = params.toString()
  const search = useQuery({
    queryKey: ['knowledge-search', submitted],
    queryFn: ({ signal }) => request<Evidence[]>(`/api/v1/knowledge/search?${submitted}`, { signal }),
    enabled: Boolean(submitted), gcTime: 0, retry: false, refetchOnWindowFocus: false,
  })
  const canSearch = query.trim() && !invalid && (visibility.scope === 'personal' || visibility.scope_id)
  return <Card>
    <CardHeader>
      <CardTitle>检索原文</CardTitle>
      <CardDescription>按公开日期核对当时可用的资料。选择对话或任务可一并搜索其专属文档。</CardDescription>
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      <form onSubmit={(event) => {
        event.preventDefault()
        if (!canSearch || search.isFetching) return
        if (submitted === current) void search.refetch()
        else setSubmitted(current)
      }}>
        <FieldGroup>
          <Field>
            <FieldLabel className="sr-only" htmlFor="knowledge-query">搜索知识库</FieldLabel>
            <InputGroup>
              <InputGroupInput id="knowledge-query" type="search" placeholder="搜索财报、公告和研究笔记" required maxLength={2000}
                value={query} onChange={(event) => setQuery(event.target.value)} />
              <InputGroupAddon><Search /></InputGroupAddon>
              <InputGroupAddon align="inline-end">
                <InputGroupButton type="submit" variant="secondary" disabled={!canSearch || search.isFetching} focusableWhenDisabled>
                  {search.isFetching && <Spinner data-icon="inline-start" />}搜索
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <FieldGroup className="grid grid-cols-1 @2xl/field-group:grid-cols-[1fr_1fr_1.5fr]">
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor="knowledge-code">证券代码</FieldLabel>
              <Input id="knowledge-code" inputMode="numeric" maxLength={6} placeholder="不限" value={code}
                aria-invalid={invalid} onChange={(event) => setCode(event.target.value)} />
              {invalid && <FieldError>请输入 6 位证券代码。</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="knowledge-date">截至日期</FieldLabel>
              <Input type="date" id="knowledge-date" value={date} min="1990-01-01"
                max={shanghaiToday()} onChange={(event) => setDate(event.target.value)} />
            </Field>
            <ScopeFields value={visibility} onChange={setVisibility} />
          </FieldGroup>
        </FieldGroup>
      </form>
      {submitted && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="text-sm text-muted-foreground">
            {current !== submitted ? '条件已更改，请重新搜索。' : search.data && `找到 ${search.data.length} 个片段`}
          </span>
          <Button size="sm" variant="ghost" onClick={() => {
            setSubmitted('')
            setQuery('')
            setCode('')
            setDate('')
            setVisibility({ scope: 'personal' })
          }}>清空搜索</Button>
        </div>
        {current === submitted && <>
          <QueryState query={search} />
          {search.data?.length === 0 && <EmptyState title="未找到相关片段" description="尝试更换关键词，或检查资料范围与公开日期。" />}
          {search.data?.map((hit) => <div key={hit.id} className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 truncate font-medium" title={hit.title}>{hit.title}</span>
              {hit.code && <Badge variant="outline">{hit.code}</Badge>}
              {!!hit.page && <span className="text-xs text-muted-foreground">第 {hit.page} 页</span>}
              {hit.document_id && <Button variant="outline" size="sm"
                aria-label={`查看原文 ${hit.title}${hit.page ? ` 第 ${hit.page} 页` : ''}`}
                onClick={() => {
                  if (hit.document_id) onRead({
                    id: hit.document_id, title: hit.title, page: hit.page ?? 1, version: hit.version, text: hit.text,
                  })
                }}>
                <FileText data-icon="inline-start" />查看原文
              </Button>}
            </div>
            <p className="wrap-anywhere whitespace-pre-wrap">{hit.text}</p>
            <p className="text-xs text-muted-foreground wrap-anywhere">{hit.source} · {formatDataDate(hit.published_at, '公开日期未知')}{hit.version && ` · 版本 ${hit.version}`}</p>
          </div>)}
        </>}
      </>}
    </CardContent>
  </Card>
}
