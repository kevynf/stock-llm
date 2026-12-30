import { useMemo, useState, type ReactNode } from 'react'
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable, type ColumnDef, type Header, type Table as TableInstance } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, MessageCirclePlus, Star } from 'lucide-react'
import type { Block, CalculationTable, DataRow, WidgetMetric } from '@stockllm/contracts'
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
      {row.original.name !== row.original.code && <div className="text-xs text-muted-foreground">{row.original.code}</div>}
    </> },
    { id: 'period', accessorFn: row => row.as_of ?? row.period, header: screening ? '筛选日' : '报告期' },
    ...(screening && block.rows.some(row => row.as_of && row.period) ? [{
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
          {group.headers.map(header => <SortHead key={header.id} header={header} />)}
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
      <Pages table={table} />
      <Button size="sm" variant="outline" disabled={!selected.length || Boolean(issue)} onClick={() => ask({
        run, codes:selectedCodes, selection:`${block.title}中的${subject}`,
        evidenceIds:[...new Set(selected.flatMap(row => row.evidence_ids))],
      })}>
        <MessageCirclePlus data-icon="inline-start" />选中追问
      </Button>
    </CardFooter>
  </Card>
}

function SortHead<T>({header}:{header:Header<T,unknown>}) {
  const sorted = header.column.getIsSorted()
  const Icon = sorted === 'asc' ? ArrowUp : ArrowDown
  const title = flexRender(header.column.columnDef.header,header.getContext())
  return <TableHead aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}>
    {header.column.getCanSort() ? <Button variant="ghost" size="xs" onClick={header.column.getToggleSortingHandler()}>
      {title}{sorted && <Icon data-icon="inline-end" />}
    </Button> : title}
  </TableHead>
}

function Pages<T>({table}:{table:TableInstance<T>}) {
  return table.getPageCount() > 1 ? <>
    <Button size="xs" variant="outline" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>上一页</Button>
    <span className="tabular-nums">{table.getState().pagination.pageIndex + 1} / {table.getPageCount()}</span>
    <Button size="xs" variant="outline" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>下一页</Button>
  </> : null
}

export function ScriptTable({result,children}:{result:CalculationTable;children?:ReactNode}) {
  const {rows,sort} = result
  const columns = useMemo(()=>Array.from(new Set(rows.flatMap(row=>Object.keys(row)))).map((key):ColumnDef<Record<string,unknown>>=>{
    const read = (row:Record<string,unknown>)=>Object.hasOwn(row,key) ? row[key] ?? undefined : undefined
    const values = rows.map(read).filter(value=>value !== undefined)
    const kinds = new Set(values.map(value=>typeof value))
    const percentage = result.percentages?.includes(key) ?? values.every(value=>
      typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)[%％]$/.test(value))
    return {
      id:'field-'+key, header:()=>key, accessorFn:row=>{
        const value = read(row)
        return percentage && typeof value === 'string' ? Number(value.slice(0,-1)) : value
      },
      enableSorting:kinds.size === 1 && !kinds.has('object'),
      sortingFn:'basic',sortUndefined:'last',
      cell:({row})=>{
        const value = read(row.original)
        if (value === undefined) return '—'
        if (typeof value !== 'object') return String(value)
        return <details><summary className="cursor-pointer">{Array.isArray(value) ? value.length+' 项' : '明细'}</summary>
          <pre className="max-h-48 max-w-80 overflow-auto text-xs">{JSON.stringify(value,null,2)}</pre></details>
      },
    }
  }),[rows,result.percentages])
  const table = useReactTable({
    data:rows,columns,getCoreRowModel:getCoreRowModel(),getSortedRowModel:getSortedRowModel(),
    getPaginationRowModel:getPaginationRowModel(),
    initialState:{sorting:sort ? [{id:'field-'+sort.by,desc:sort.direction==='desc'}] : []},
  })
  return <Card size="sm" className="min-w-0">
    <CardHeader>
      <CardTitle>计算结果 {children}</CardTitle>
      <CardDescription>{rows.length} 条记录{columns.some(column=>column.enableSorting) && ' · 点击列名排序'}</CardDescription>
    </CardHeader>
    <CardContent className="min-w-0">
      <Table className="tabular-nums">
        <TableHeader>{table.getHeaderGroups().map(group=><TableRow key={group.id}>
          {group.headers.map(header=><SortHead key={header.id} header={header} />)}
        </TableRow>)}</TableHeader>
        <TableBody>{table.getRowModel().rows.map(row=><TableRow key={row.id}>
          {row.getVisibleCells().map(cell=><TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell,cell.getContext())}</TableCell>)}
        </TableRow>)}</TableBody>
      </Table>
    </CardContent>
    {table.getPageCount()>1 && <CardFooter className="gap-2"><Pages table={table} /></CardFooter>}
  </Card>
}
