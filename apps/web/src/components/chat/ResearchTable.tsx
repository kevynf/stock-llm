import { useMemo, useState } from 'react'
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, MessageCirclePlus, Star } from 'lucide-react'
import type { Block, DataRow, WidgetMetric } from '@stockllm/contracts'
import { RequestError } from '@/components/management/Management'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Citations } from './Evidence'
import { useSaveStock, useWatchlist } from '@/hooks/use-watchlist'
import { SaveWidget } from '@/components/widgets/WidgetContent'
import { metricChoices } from '@/components/widgets/catalog'
import { companyLimitIssue } from '@/lib/study'
import { metricFormat } from '@/lib/format'
import type { FinancialProps } from './ResearchData'

export default function ResearchTable({ block, sources, run, ask }: FinancialProps & { block: Extract<Block, { type: 'table' }> }) {
  const watchlist = useWatchlist()
  const save = useSaveStock()
  const screening = block.columns.some(column => column.key === 'passed')
  const columns = useMemo<ColumnDef<DataRow>[]>(() => [
    { accessorKey: 'name', header: '公司', cell: ({ row }) => <>
      <span className="font-medium">{row.original.name}</span>
      <div className="text-xs text-muted-foreground">{row.original.code}</div>
    </> },
    { id: 'period', accessorFn: row => row.as_of ?? row.period, header: screening ? '筛选日' : '报告期' },
    ...(screening && block.rows.some(row => row.as_of) ? [{
      id: 'report', header: '财报期', accessorFn: (row: DataRow) => row.as_of && row.period || '—',
    }] : []),
    ...block.columns.map((column): ColumnDef<DataRow> => {
      const { unit, format } = metricFormat(column.key, column.unit)
      return {
        id: `metric-${column.key}`,
        accessorFn: row => row.values[column.key] ?? undefined,
        header: column.label + (unit ? `（${unit}）` : ''),
        sortUndefined: 'last',
        sortingFn: 'basic',
        cell: ({ row }) => {
          const value = row.original.values[column.key]
          return <span className="block text-right" title={value == null ? '缺失' : `${value} ${column.unit}`}>
            {format(value)}
          </span>
        },
      }
    }),
  ], [block.columns, block.rows, screening])
  const table = useReactTable({
    data: block.rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  })
  const selected = table.getSelectedRowModel().rows.map(row => row.original)
  const selectedCodes = [...new Set(selected.map(row => row.code))]
  const issue = companyLimitIssue(selectedCodes.length)
  const boardCodes = selectedCodes.length ? selectedCodes : [...new Set(block.rows.map(row => row.code))]
  const choices = metricChoices.filter(item => block.columns.some(column => column.key === item.value))
  const [metric,setMetric] = useState<WidgetMetric>()
  const selectedMetric = choices.find(item => item.value === metric)?.value ?? choices[0]?.value
  const subject = selected.map(row => `${row.name} ${row.code}（${screening ? '筛选日' : '报告期'} ${row.as_of ?? row.period}）`).join('、')
  return <Card size="sm">
    <CardHeader>
      <CardTitle>{block.title}</CardTitle>
      <CardDescription>{block.rows.length} 条记录 · 点击列名排序，勾选后继续研究</CardDescription>
    </CardHeader>
    <CardContent>
      <Table className="tabular-nums">
        <TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>
          <TableHead><Checkbox aria-label="全选本页" checked={table.getIsAllPageRowsSelected()} indeterminate={table.getIsSomePageRowsSelected()} onCheckedChange={checked => table.toggleAllPageRowsSelected(checked)} /></TableHead>
          {group.headers.map(header => {
            const sorted = header.column.getIsSorted()
            const Icon = sorted === 'asc' ? ArrowUp : ArrowDown
            return <TableHead key={header.id} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}>
              <Button variant="ghost" size="xs" onClick={header.column.getToggleSortingHandler()}>
                {flexRender(header.column.columnDef.header, header.getContext())}{sorted && <Icon data-icon="inline-end" />}
              </Button>
            </TableHead>
          })}
          <TableHead>依据</TableHead>
          <TableHead>自选</TableHead>
        </TableRow>)}</TableHeader>
        <TableBody>{table.getRowModel().rows.map(row => {
          const item = row.original
          const saved = watchlist.data?.some(stock => stock.code === item.code)
          return <TableRow key={row.id} data-state={row.getIsSelected() ? 'selected' : undefined}>
            <TableCell><Checkbox aria-label={`选择 ${item.name} ${item.as_of ?? item.period}`} checked={row.getIsSelected()} onCheckedChange={checked => row.toggleSelected(checked)} /></TableCell>
            {row.getVisibleCells().map(cell => <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>)}
            <TableCell><Citations ids={item.evidence_ids} sources={sources} /></TableCell>
            <TableCell>
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon-sm" />} aria-label={`${item.name}${saved ? '已加入自选' : '加入自选'}`}
                  disabled={!watchlist.isSuccess || saved || save.isPending} onClick={() => save.mutate({ code: item.code, name: item.name })}>
                  <Star fill={saved ? 'currentColor' : 'none'} />
                </TooltipTrigger>
                <TooltipContent>{saved ? '已加入自选' : '加入自选'}</TooltipContent>
              </Tooltip>
            </TableCell>
          </TableRow>
        })}</TableBody>
      </Table>
      <RequestError error={watchlist.error} retry={() => void watchlist.refetch()} />
      <RequestError error={save.error} />
    </CardContent>
    <CardFooter className="flex-wrap gap-2">
      <span className="mr-auto text-xs text-muted-foreground">已选 {selected.length} 条</span>
      {issue && <span role="status" className="text-xs text-muted-foreground">{issue}</span>}
      {boardCodes.length > 0 && boardCodes.length <= 6 && selectedMetric && <>
        <Select value={selectedMetric} items={choices} onValueChange={value => { if (value) setMetric(value) }}>
          <SelectTrigger size="sm" aria-label="存入抽屉的财务指标"><SelectValue /></SelectTrigger>
          <SelectContent><SelectGroup>
            {choices.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>
        <SaveWidget key={`${boardCodes.join(',')}-${selectedMetric}`} tile={{width:3,height:2,spec:{
          kind:'financials',metric:selectedMetric,codes:boardCodes,data_mode:run.data_mode,
        }}} />
      </>}
      {table.getPageCount() > 1 && <>
        <Button size="xs" variant="outline" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>上一页</Button>
        <span className="tabular-nums">{table.getState().pagination.pageIndex + 1} / {table.getPageCount()}</span>
        <Button size="xs" variant="outline" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>下一页</Button>
      </>}
      <Button size="sm" variant="outline" disabled={!selected.length || Boolean(issue)} onClick={() => ask({
        run, codes:selectedCodes, selection:`${block.title}中的${subject}`,
        evidenceIds:[...new Set(selected.flatMap(row => row.evidence_ids))],
      })}>
        <MessageCirclePlus data-icon="inline-start" />选中追问
      </Button>
    </CardFooter>
  </Card>
}
