import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, ShieldAlert } from 'lucide-react'
import { request } from '@/api'
import type { Memory } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { usePreferences } from '@/hooks/use-preferences'
import { ConfirmAction, QueryState, RequestError } from '@/components/management/Management'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { formatDataTime } from '@/lib/date'

type MemoryAction =
  | { kind: 'edit'; item?: Memory; content: string }
  | { kind: 'toggle' | 'delete'; item: Memory }

export function Memories() {
  const client = useQueryClient()
  const [action, setAction] = useState<MemoryAction>()
  const memories = useQuery({ queryKey: ['memories'], queryFn: ({ signal }) => request<Memory[]>('/api/v1/memories', { signal }) })
  const prefs = usePreferences()
  const change = useMutation({
    mutationFn: async (operation: MemoryAction) => {
      const path = '/api/v1/memories' + (operation.item ? `/${encodeURIComponent(operation.item.id)}` : '')
      if (operation.kind === 'delete') return request<void>(path, { method: 'DELETE' })
      const patch = operation.kind === 'edit' ? { content: operation.content.trim() } : { enabled: !operation.item.enabled }
      await request<Memory>(path, { method: operation.item ? 'PATCH' : 'POST', body: JSON.stringify(patch) })
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['memories'] })
      setAction(undefined)
    },
  })
  function open(operation: MemoryAction) {
    change.reset()
    setAction(operation)
  }
  return <Card>
    <CardHeader>
      <CardTitle>长期偏好</CardTitle>
      <CardDescription>停用后保留内容，忘记后删除。只有启用的偏好才可以参与研究。</CardDescription>
      <CardAction><Button onClick={() => open({ kind: 'edit', content: '' })}><Plus data-icon="inline-start" />添加偏好</Button></CardAction>
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      <QueryState query={prefs} />
      {prefs.data && <Alert>
        <ShieldAlert />
        <AlertTitle>{prefs.data.use_memory ? '已允许模型使用长期偏好' : '默认不向模型提供长期偏好'}</AlertTitle>
        <AlertDescription>可在设置中调整默认权限。授权后，启用的偏好可能发送给外部模型。</AlertDescription>
      </Alert>}
      <QueryState query={memories} />
      {memories.data?.length === 0 && <EmptyState title="还没有长期偏好" description="例如，分析制造业公司时优先比较自由现金流。" />}
      {memories.data?.length ? <Table className="min-w-[600px]">
        <TableHeader><TableRow>
          <TableHead>偏好内容</TableHead><TableHead>状态</TableHead><TableHead>更新时间</TableHead><TableHead className="text-right">操作</TableHead>
        </TableRow></TableHeader>
        <TableBody>{memories.data.map((item) => <TableRow key={item.id}>
          <TableCell className="min-w-40 whitespace-pre-wrap wrap-anywhere">{item.content}</TableCell>
          <TableCell><Badge variant={item.enabled ? 'secondary' : 'outline'}>{item.enabled ? '已启用' : '已停用'}</Badge></TableCell>
          <TableCell>{formatDataTime(item.updated_at)}</TableCell>
          <TableCell><div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => open({ kind: 'edit', item, content: item.content })}>编辑</Button>
            <Button variant="outline" size="sm" onClick={() => open({ kind: 'toggle', item })}>{item.enabled ? '停用' : '启用'}</Button>
            <Button variant="destructive" size="sm" onClick={() => open({ kind: 'delete', item })}>忘记</Button>
          </div></TableCell>
        </TableRow>)}</TableBody>
      </Table> : null}
    </CardContent>
    {action?.kind === 'edit' && <Dialog open onOpenChange={(open) => { if (!open && !change.isPending) setAction(undefined) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!change.isPending}>
        <DialogHeader>
          <DialogTitle>{action.item ? '编辑偏好' : '添加偏好'}</DialogTitle>
          <DialogDescription>请避免填写敏感信息。授权使用长期偏好时，相关内容可能发送给外部模型。</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-disabled={change.isPending}>
            <FieldLabel htmlFor="memory-text">偏好内容</FieldLabel>
            <Textarea id="memory-text" value={action.content} disabled={change.isPending} maxLength={2000} className="max-h-64"
              onChange={(event) => setAction({ ...action, content: event.target.value })} />
          </Field>
          <RequestError error={change.error} />
        </FieldGroup>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={change.isPending} />}>取消</DialogClose>
          <Button disabled={change.isPending || !action.content.trim() || action.content.trim() === action.item?.content}
            onClick={() => change.mutate(action)}>
            {change.isPending && <Spinner data-icon="inline-start" />}保存偏好
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    {action && action.kind !== 'edit' && <ConfirmAction
      title={action.kind === 'delete' ? '忘记这条偏好？' : action.item.enabled ? '停用这条偏好？' : '启用这条偏好？'}
      description={action.kind === 'delete' ? '删除后无法恢复这条偏好。' : action.item.enabled
        ? '停用后，后续研究不再使用这条偏好。' : '授权使用长期偏好时，这条内容可能发送给外部模型。'}
      action={action.kind === 'delete' ? '确认忘记' : action.item.enabled ? '确认停用' : '确认启用'}
      destructive={action.kind === 'delete'} pending={change.isPending} error={change.error}
      onCancel={() => setAction(undefined)} onConfirm={() => change.mutate(action)}>
      <p className="max-h-48 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere">{action.item.content}</p>
    </ConfirmAction>}
  </Card>
}
