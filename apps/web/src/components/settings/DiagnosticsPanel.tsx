import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CircleAlert, RefreshCw } from 'lucide-react'
import { request } from '@/api'
import type { Diagnostics, RunSummary } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { formatCost } from '@/lib/format'
import { QueryState, type ManagementProps } from '@/components/management/Management'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { threadsQuery } from '@/hooks/workspace-queries'
import { useConversation, statusLabel } from '@/hooks/use-run-stream'
import { formatDataTime } from '@/lib/date'

const originLabels = { interactive: '对话', trial: '试跑', automation: '正式任务' }

function duration(milliseconds: number | null) {
  if (milliseconds === null) return '—'
  return milliseconds < 1000 ? `${Math.round(milliseconds)} ms` : `${(milliseconds / 1000).toFixed(2)} 秒`
}

function RecentRuns({ rows }: { rows: RunSummary[] }) {
  return <div className="flex min-w-0 flex-col gap-2">
    <h3 className="text-sm font-medium">近 30 天运行情况</h3>
    <Table>
      <TableHeader><TableRow>
        <TableHead>来源</TableHead>
        <TableHead className="text-right">运行 / 失败</TableHead>
        <TableHead className="text-right">耗时样本</TableHead>
        <TableHead className="text-right">P50</TableHead>
        <TableHead className="text-right">P95</TableHead>
        <TableHead className="text-right">用量已知 / 未知</TableHead>
        <TableHead className="text-right">已记录 Token</TableHead>
      </TableRow></TableHeader>
      <TableBody>{rows.map(row => <TableRow key={`${row.origin}-${row.data_mode}`} className="tabular-nums">
        <TableCell>{originLabels[row.origin]} · {row.data_mode === 'demo' ? '示例' : '真实'}</TableCell>
        <TableCell className="text-right">{row.runs} / {row.failed}</TableCell>
        <TableCell className="text-right">{row.samples}</TableCell>
        <TableCell className="text-right">{duration(row.p50_ms)}</TableCell>
        <TableCell className="text-right">{duration(row.p95_ms)}</TableCell>
        <TableCell className="text-right">{row.measured} / {row.unreported}</TableCell>
        <TableCell className="text-right">{row.tokens?.toLocaleString('zh-CN') ?? '—'}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
    <p className="text-xs text-muted-foreground">耗时从提交算到完成，含排队，排除审批记录。P50 是中位数，P95 表示约 95% 的样本在这一时间内完成。用量仅统计有模型或用量记录的运行。</p>
  </div>
}

function Usage({ onOpenChat }: ManagementProps) {
  const [chatId, setChatId] = useState('')
  const threads = useQuery(threadsQuery)
  const items = threads.data?.map((thread) => ({ value: thread.id, label: thread.title })) ?? []
  const thread = useConversation(chatId, 'poll')
  return <Card>
    <CardHeader>
      <CardTitle>对话用量与费用</CardTitle>
      <CardDescription>按运行查看模型用量。费用以美元估算，缺少用量或费率时显示未知，实际费用以服务商账单为准。</CardDescription>
      {chatId && <CardAction><Button variant="outline" onClick={() => onOpenChat(chatId)}>打开对话<ArrowUpRight data-icon="inline-end" /></Button></CardAction>}
    </CardHeader>
    <CardContent className="flex flex-col gap-3">
      <QueryState query={threads} />
      {threads.data?.length === 0 && <EmptyState title="尚无对话" description="发起研究后，可在此按对话查看用量。" />}
      {items.length > 0 && <FieldGroup>
        <Field>
          <FieldLabel htmlFor="usage-thread">研究对话</FieldLabel>
          <Select items={items} value={chatId || null} onValueChange={(value) => setChatId(value ?? '')}>
            <SelectTrigger id="usage-thread" className="w-full min-w-0"><SelectValue placeholder="选择需要核对的对话" /></SelectTrigger>
            <SelectContent><SelectGroup>
              {items.map((item) => <SelectItem key={item.value} value={item.value}>
                <span className="block truncate" title={item.label}>{item.label}</span>
              </SelectItem>)}
            </SelectGroup></SelectContent>
          </Select>
        </Field>
      </FieldGroup>}
      {chatId && <QueryState query={thread} />}
      {thread.data?.runs.length === 0 && <EmptyState title="此对话尚未运行" description="研究完成后，可在这里查看模型及用量。" />}
      {thread.data?.runs.length ? <Table className="min-w-[650px]">
        <TableHeader><TableRow>
          <TableHead>时间</TableHead><TableHead>来源</TableHead><TableHead>模型</TableHead><TableHead>状态</TableHead>
          <TableHead className="text-right">输入 Token</TableHead><TableHead className="text-right">输出 Token</TableHead><TableHead className="text-right">预估费用</TableHead>
        </TableRow></TableHeader>
        <TableBody>{thread.data.runs.slice().reverse().map((run) => <TableRow key={run.id}>
          <TableCell>{formatDataTime(run.created_at)}</TableCell>
          <TableCell>{originLabels[run.trial ? 'trial' : run.automation_id ? 'automation' : 'interactive']}</TableCell>
          <TableCell className="max-w-48 truncate" title={run.model}>{run.model ?? '未记录'}</TableCell>
          <TableCell>{statusLabel[run.status]}</TableCell>
          <TableCell className="text-right tabular-nums">{run.usage?.input?.toLocaleString('zh-CN') ?? '未知'}</TableCell>
          <TableCell className="text-right tabular-nums">{run.usage?.output?.toLocaleString('zh-CN') ?? '未知'}</TableCell>
          <TableCell className="text-right tabular-nums">{formatCost(run.usage?.cost)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : null}
    </CardContent>
  </Card>
}

export function DiagnosticsPanel({ onOpenChat }: ManagementProps) {
  const query = useQuery({ queryKey: ['diagnostics'], queryFn: ({ signal }) => request<Diagnostics>('/api/v1/diagnostics', { signal }), staleTime: 0 })
  const data = query.data
  return <div className="flex min-w-0 flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle>运行诊断</CardTitle>
        <CardDescription>查看服务连接、任务积压与运行失败情况。</CardDescription>
        <CardAction><Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}刷新诊断
        </Button></CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <QueryState query={query} />
        {data && <>
          <div className="flex flex-wrap gap-2">
            <Badge variant={data.database ? 'secondary' : 'destructive'}>数据库{data.database ? '正常' : '不可用'}</Badge>
            <Badge variant={data.data_module ? 'secondary' : 'destructive'}>数据模块{data.data_module ? '正常' : '不可用'}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {Object.entries({ 运行总数: data.runs, 等待执行: data.queued, 执行失败: data.failed, '已记录 Token': data.tokens }).map(([label, count]) =>
              <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-mono tabular-nums">{count?.toLocaleString('zh-CN') ?? '未知'}</dd></div>)}
          </dl>
          {!!data.summary?.length && <RecentRuns rows={data.summary} />}
          {data.last_error && <Alert variant="destructive">
            <CircleAlert /><AlertTitle>最近一次错误</AlertTitle><AlertDescription>{data.last_error}</AlertDescription>
          </Alert>}
        </>}
      </CardContent>
    </Card>
    <Usage onOpenChat={onOpenChat} />
  </div>
}
