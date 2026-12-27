import { useState } from 'react'
import { ChartCandlestick, Columns3, Plus, Trash2 } from 'lucide-react'
import type { WatchItem } from '@stockllm/contracts'
import { useSaveStock, useWatchlist, useRemoveStock } from '@/hooks/use-watchlist'
import { ConfirmAction, QueryState, RequestError } from '@/components/management/Management'
import { EmptyState } from '@/components/EmptyState'
import { companyLimitIssue } from '@/lib/study'
import { StockPicker } from '@/components/chat/StockPicker'
import { useRowSelection } from '@/hooks/use-row-selection'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

export function WatchlistPage({ onStudy }: { onStudy: (codes: string[]) => void }) {
  const watchlist = useWatchlist()
  const save = useSaveStock()
  const [codes, setCodes] = useState<string[]>([])
  const [note, setNote] = useState<string>()
  const [removing, setRemoving] = useState<WatchItem>()
  const items = watchlist.data ?? []
  const selection = useRowSelection(items.map(item => item.code))
  const issue = companyLimitIssue(selection.selected.size)
  const existing = items.find(item => item.code === codes[0])
  const remove = useRemoveStock()
  const canSave = watchlist.isSuccess && codes.length > 0 && !save.isPending && !remove.isPending

  return <div className="flex min-w-0 flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle>关注公司</CardTitle>
        <CardDescription>按公司记录关注点，勾选多只股票后可直接比较。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={event => {
          event.preventDefault()
          if (!canSave) return
          save.mutate({ code: codes[0], name: existing?.name, note: note?.trim() }, {
            onSuccess: () => { setCodes([]); setNote(undefined) },
          })
        }}>
          <FieldSet disabled={save.isPending} className="grid gap-3 lg:grid-cols-[1fr_1fr_auto]">
            <StockPicker
              mode="live"
              codes={codes}
              label="添加股票"
              showWatchlist={false}
              single
              onChange={selected => {
                setCodes(selected)
                setNote(undefined)
              }}
            />
            <Field>
              <FieldLabel htmlFor="stock-note">研究备注</FieldLabel>
              <Input id="stock-note" value={note ?? existing?.note ?? ''} placeholder="例如，关注经营现金流" maxLength={500} onChange={event => setNote(event.target.value)} />
            </Field>
            <Button type="submit" className="lg:mt-7" disabled={!canSave}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
              {existing ? '保存备注' : '加入自选'}
            </Button>
          </FieldSet>
        </form>
        <QueryState query={watchlist} />
        <RequestError error={save.error} />
        {watchlist.isSuccess && !items.length && <EmptyState title="还没有自选股" description="输入代码或从研究表格中加入第一家公司。" />}
        {!!items.length && <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">已选 {selection.selected.size} / {items.length} 家公司</span>
            {issue && <span role="status" className="text-sm text-muted-foreground">{issue}</span>}
            <Button size="sm" variant="outline" disabled={!selection.selected.size || Boolean(issue)} onClick={() => onStudy([...selection.selected])}>
              <Columns3 data-icon="inline-start" />{selection.selected.size === 1 ? '研究所选公司' : '比较所选公司'}
            </Button>
          </div>
          <Table>
            <TableHeader><TableRow>
              <TableHead><Checkbox aria-label="全选自选股" checked={selection.allSelected} indeterminate={selection.someSelected} onCheckedChange={selection.toggleAll} /></TableHead>
              <TableHead>证券</TableHead><TableHead>研究备注</TableHead><TableHead className="text-right">操作</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {items.map(item => <TableRow key={item.code}>
                <TableCell><Checkbox aria-label={`选择 ${item.name}`} checked={selection.selected.has(item.code)} onCheckedChange={checked => selection.toggle(item.code, checked)} /></TableCell>
                <TableCell>{item.name}<div className="text-xs text-muted-foreground tabular-nums">{item.code}</div></TableCell>
                <TableCell className="min-w-44 whitespace-normal wrap-anywhere">{item.note || '—'}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="outline" onClick={() => onStudy([item.code])}><ChartCandlestick data-icon="inline-start" />研究</Button>
                    <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => { setCodes([item.code]); setNote(undefined); document.getElementById('stock-note')?.focus() }}>编辑</Button>
                    <Button size="sm" variant="destructive" disabled={save.isPending} onClick={() => { remove.reset(); setRemoving(item) }}><Trash2 data-icon="inline-start" />移除</Button>
                  </div>
                </TableCell>
              </TableRow>)}
            </TableBody>
          </Table>
        </>}
      </CardContent>
    </Card>
    {removing && <ConfirmAction title={`从自选股移除 ${removing.name}？`} action="确认移除" destructive
      description="相关的对话和研究记录将继续保留。"
      pending={remove.isPending} error={remove.error} onCancel={() => setRemoving(undefined)}
      onConfirm={() => remove.mutate(removing.code, { onSuccess: () => {
        if (codes[0] === removing.code) { setCodes([]); setNote(undefined) }
        setRemoving(undefined)
      } })} />}
  </div>
}
