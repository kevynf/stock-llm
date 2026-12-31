import { useId, useState } from 'react'
import { ArrowUpRight, Search } from 'lucide-react'
import type { Run } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { evidenceById, EvidenceSheet } from '@/components/chat/Evidence'
import { evidencePreview } from '@/components/chat/calculation'
import { formatDataTime } from '@/lib/date'
import { runPath } from '@/hooks/use-run-stream'
import { outputBudget } from '@/lib/study'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatCost } from '@/lib/format'
import type { ManagementProps } from './Management'
import { MetricChanges } from './MetricChanges'

function EvidenceChanges({ earlier, later }: { earlier: Run; later: Run }) {
  const id = useId()
  const before = evidenceById(earlier.blocks)
  const after = evidenceById(later.blocks)
  const groups = {
    added: { label: '仅后次', items: [...after.values()].filter(item => !before.has(item.id)) },
    removed: { label: '仅前次', items: [...before.values()].filter(item => !after.has(item.id)) },
    shared: { label: '共同引用', items: [...after.values()].filter(item => before.has(item.id)) },
  }
  const [group, setGroup] = useState<keyof typeof groups>(() => groups.added.items.length ? 'added' : groups.removed.items.length ? 'removed' : 'shared')
  const [search, setSearch] = useState('')
  const [selection, setSelection] = useState<{ id: string; side: 'before' | 'after' }>()
  const source = selection && (selection.side === 'before' ? before : after).get(selection.id)
  const query = search.trim().toLowerCase()
  const items = groups[group].items.filter(item => !query || [item.code, item.title, item.source, item.period, item.text]
    .some(value => value?.toLowerCase().includes(query)))

  if (!before.size && !after.size) return <EmptyState title="两次运行均无可用引用" description="可打开各次结果，核对研究内容和数据缺口。" />
  return <>
    <FieldGroup className="gap-3">
      <Field>
        <FieldTitle id={id}>引用变化</FieldTitle>
        <ToggleGroup aria-labelledby={id} size="sm" variant="outline" spacing={1} className="max-w-full flex-wrap" value={[group]}
          onValueChange={([value]) => { if (value) setGroup(value as keyof typeof groups) }}>
          {Object.entries(groups).map(([key, entry]) => <ToggleGroupItem value={key} key={key}>
            {entry.label}<span className="text-xs text-muted-foreground tabular-nums">{entry.items.length} 项</span>
          </ToggleGroupItem>)}
        </ToggleGroup>
        <FieldDescription>按引用标识对照。引用增减可能源于研究范围或版本变化，请核对原文。</FieldDescription>
      </Field>
      <Field>
        <FieldLabel className="sr-only" htmlFor={`${id}-search`}>筛选引用</FieldLabel>
        <InputGroup>
          <InputGroupInput id={`${id}-search`} type="search" value={search} placeholder="搜索公司、代码、报告期或原文" onChange={event => setSearch(event.target.value)} />
          <InputGroupAddon><Search /></InputGroupAddon>
        </InputGroup>
      </Field>
    </FieldGroup>
    {!items.length && <EmptyState title={query ? '未找到匹配的引用' : '此分组没有引用'} description="请更换关键词或切换分组。" />}
    <ItemGroup className="min-w-0">
      {items.map(item => <Item key={item.id} size="sm" variant="outline">
        <ItemContent className="min-w-0 basis-52">
          <ItemTitle className="max-w-full"><span className="truncate" title={item.title}>{item.title}</span></ItemTitle>
          <ItemDescription className="wrap-anywhere">{[item.code, item.source, item.published_at].filter(Boolean).join(' · ')}</ItemDescription>
          <ItemDescription className="wrap-anywhere">{evidencePreview(item)}</ItemDescription>
        </ItemContent>
        <ItemActions className="flex-wrap">
          {before.has(item.id) && <Button variant="outline" size="sm" onClick={() => setSelection({ id: item.id, side: 'before' })}>查看前次</Button>}
          {after.has(item.id) && <Button variant="outline" size="sm" onClick={() => setSelection({ id: item.id, side: 'after' })}>查看后次</Button>}
        </ItemActions>
      </Item>)}
    </ItemGroup>
    {source && <EvidenceSheet source={source} evidence={selection.side === 'before' ? before : after} runId={selection.side === 'before' ? earlier.id : later.id} onClose={() => setSelection(undefined)} />}
  </>
}

export function RunComparison({ runs, onOpenChat }: ManagementProps & { runs: Run[] }) {
  const id = useId()
  const [earlierId, setEarlierId] = useState(runs[1].id)
  const [laterId, setLaterId] = useState(runs[0].id)
  const earlier = runs.find(run => run.id === earlierId)
  const later = runs.find(run => run.id === laterId)
  const options = runs.map(run => ({
    value: run.id, label: `${formatDataTime(run.created_at)} · ${run.trial ? '试跑' : '正式'} · 第 ${run.revision ?? '—'} 版`,
  }))
  if (!earlier || !later) return <EmptyState title="运行记录已更新" description="请返回历史重新选择。" />

  function summary(run: Run, first: boolean, choices: typeof options) {
    const fieldId = `${id}-${run.id}`
    return <Field>
      <FieldLabel htmlFor={fieldId}>{first ? '前次运行' : '后次运行'}</FieldLabel>
      <Select items={choices} value={run.id} onValueChange={value => { if (value) (first ? setEarlierId : setLaterId)(value) }}>
        <SelectTrigger id={fieldId} className="w-full min-w-0"><SelectValue className="min-w-0 truncate" /></SelectTrigger>
        <SelectContent><SelectGroup>
          {choices.map(choice => <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
      <FieldDescription className="wrap-anywhere">
        {run.watchlist ? '运行时自选股' : run.codes.length ? '指定公司' : '按研究要求'}
        {!!run.codes.length && ` ${run.codes.length} 家 · ${run.codes.join('、')}`}
      </FieldDescription>
      <p className="text-xs text-muted-foreground">总输出上限 {outputBudget(run)} · 预估费用 {formatCost(run.usage?.cost)}</p>
      <Button variant="outline" size="sm" onClick={() => onOpenChat(runPath(run.chat_id, run.id))}>
        查看{first ? '前次' : '后次'}结果<ArrowUpRight data-icon="inline-end" />
      </Button>
    </Field>
  }

  return <>
    <FieldGroup className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
      {summary(earlier, true, options.slice(runs.indexOf(later) + 1))}
      {summary(later, false, options.slice(0, runs.indexOf(earlier)))}
    </FieldGroup>
    {(earlier.data_mode !== later.data_mode || earlier.revision !== later.revision || Boolean(earlier.trial) !== Boolean(later.trial)) && <Alert>
      <AlertDescription>两次运行的数据来源、任务版本或运行类型不同，请先核对比较口径。</AlertDescription>
    </Alert>}
    {earlier.data_mode === later.data_mode && <MetricChanges earlier={earlier} later={later} />}
    <EvidenceChanges key={`${earlier.id}/${later.id}`} earlier={earlier} later={later} />
  </>
}
