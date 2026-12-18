import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { request } from '@/api'
import { EmptyState } from '@/components/EmptyState'
import { QueryState } from '@/components/management/Management'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDataTime } from '@/lib/date'

type Source = { id: string; provider: string; name: string; status: string; message: string }

const sourceStatus: Record<string, string> = {
  ok: '正常', available: '可用', cached: '缓存', unavailable: '不可用', error: '异常', disabled: '已停用',
}

export function DataSources() {
  const sources = useQuery({
    queryKey: ['sources'], queryFn: ({ signal }) => request<Source[]>('/api/v1/sources', { signal }, 120_000),
    retry: false, refetchOnWindowFocus: false,
  })
  return <Card>
    <CardHeader>
      <CardTitle>数据源与插件</CardTitle>
      <CardDescription>查看已配置的数据来源和本地 SDK。安装状态不代表上游在线。{sources.dataUpdatedAt > 0 && `上次读取于 ${formatDataTime(new Date(sources.dataUpdatedAt).toISOString())}。`}</CardDescription>
      <CardAction><Button variant="outline" disabled={sources.isFetching} onClick={() => void sources.refetch()}>
        {sources.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}刷新状态
      </Button></CardAction>
    </CardHeader>
    <CardContent>
      <QueryState query={sources} />
      {sources.data?.length === 0 && <EmptyState title="尚无数据源记录" description="请检查数据源配置，或稍后刷新。" />}
      {sources.data?.length ? <Table className="min-w-[500px]">
        <TableHeader><TableRow><TableHead>提供方</TableHead><TableHead>数据项目</TableHead><TableHead>状态</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
        <TableBody>{sources.data.map((source) => <TableRow key={source.id}>
          <TableCell className="max-w-48 truncate" title={source.provider}>{source.provider}</TableCell>
          <TableCell className="max-w-56 whitespace-normal wrap-anywhere">{source.name}</TableCell>
          <TableCell><Badge variant={['error', 'unavailable'].includes(source.status) ? 'destructive' : 'outline'}>
            {sourceStatus[source.status] ?? source.status}
          </Badge></TableCell>
          <TableCell className="min-w-48 whitespace-normal wrap-anywhere">{source.message || '—'}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : null}
    </CardContent>
  </Card>
}
