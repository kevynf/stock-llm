import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { useDocuments, resetKnowledgeCaches } from '@/hooks/use-documents'
import { automationsQuery, threadsQuery } from '@/hooks/workspace-queries'
import { request } from '@/api'
import type { DocumentInfo } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { ConfirmAction, QueryState, type ManagementProps } from '@/components/management/Management'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDataDate } from '@/lib/date'
import { DocumentPage, type PageRef } from './DocumentPage'
import { DocumentSearch } from './DocumentSearch'
import { ImportDocument } from './ImportDocument'
import { scopeNames } from './ScopeFields'

export function Documents({ onOpenChat }: ManagementProps) {
  const client = useQueryClient()
  const [importing, setImporting] = useState(false)
  const [reading, setReading] = useState<PageRef>()
  const [removing, setRemoving] = useState<DocumentInfo>()
  const documents = useDocuments()
  const threads = useQuery({
    ...threadsQuery,
    enabled: documents.data?.some((item) => item.scope === 'chat') ?? false,
  })
  const tasks = useQuery({
    ...automationsQuery,
    enabled: documents.data?.some((item) => item.scope === 'automation') ?? false,
  })
  const scopes = new Map([
    ...(threads.data ?? []).map((item) => [item.id, item.title] as const),
    ...(tasks.data ?? []).map((item) => [item.id, item.name] as const),
  ])
  const remove = useMutation({
    mutationFn: (id: string) => request<void>(`/api/v1/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: async (_, id) => {
      client.setQueryData<DocumentInfo[]>(['documents'], (rows) => rows?.filter((row) => row.id !== id))
      await resetKnowledgeCaches(client)
      setRemoving(undefined)
    },
  })
  return <div className="flex min-w-0 flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle>知识库文档</CardTitle>
        <CardDescription>保存原文与出处。模型使用权限在设置中管理。</CardDescription>
        <CardAction><Button onClick={() => setImporting(true)}><Upload data-icon="inline-start" />导入文档</Button></CardAction>
      </CardHeader>
      <CardContent>
        <QueryState query={documents} />
        {documents.data?.length === 0 && <EmptyState title="还没有文档" description="导入一份财报或研究笔记，即可检索原文并核对出处。" />}
        {documents.data?.length ? <Table className="min-w-[680px]">
          <TableHeader><TableRow>
            <TableHead>文档与来源</TableHead><TableHead>资料范围</TableHead><TableHead>公开日期</TableHead>
            <TableHead>索引</TableHead><TableHead className="text-right">操作</TableHead>
          </TableRow></TableHeader>
          <TableBody>{documents.data.map((item) => <TableRow key={item.id}>
            <TableCell className="max-w-xs">
              <p className="truncate font-medium" title={item.title}>{item.title}</p>
              <p className="truncate text-xs text-muted-foreground" title={item.source}>{item.version} · {item.code && `${item.code} · `}{item.pages} 页 · {item.source}</p>
            </TableCell>
            <TableCell className="max-w-44">
              <Badge variant="outline">{scopeNames[item.scope]}</Badge>
              {item.scope_id && <p className="truncate text-xs text-muted-foreground" title={scopes.get(item.scope_id) ?? item.scope_id}>
                {scopes.get(item.scope_id) ?? item.scope_id}
              </p>}
            </TableCell>
            <TableCell>{formatDataDate(item.published_at, '未知')}</TableCell>
            <TableCell><Badge variant={item.indexed ? 'secondary' : 'outline'}>{item.indexed ? '已索引' : '未索引'}</Badge></TableCell>
            <TableCell><div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setReading({ id: item.id, title: item.title, page: 1, version: item.version })}>查看原文</Button>
              <Button variant="destructive" size="sm" onClick={() => { remove.reset(); setRemoving(item) }}>撤回</Button>
            </div></TableCell>
          </TableRow>)}</TableBody>
        </Table> : null}
      </CardContent>
    </Card>
    <DocumentSearch onRead={setReading} />
    {importing && <ImportDocument onClose={() => setImporting(false)} />}
    {reading && <Dialog open onOpenChange={open => { if (!open) setReading(undefined) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="wrap-anywhere">{reading.title}</DialogTitle>
          <DialogDescription>查看文档原文</DialogDescription>
        </DialogHeader>
        <DocumentPage initial={reading} onOpenChat={onOpenChat} />
      </DialogContent>
    </Dialog>}
    {removing && <ConfirmAction title="撤回文档？" action="确认撤回" destructive
      description={`撤回《${removing.title}》${removing.version} 将删除原件和相关引用，并可能中断正在使用知识库的研究。`}
      pending={remove.isPending} error={remove.error} onCancel={() => setRemoving(undefined)} onConfirm={() => remove.mutate(removing.id)} />}
  </div>
}
