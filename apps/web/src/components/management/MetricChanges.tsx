import type { Run } from '@stockllm/contracts'
import { Badge } from '@/components/ui/badge'
import { Field, FieldDescription, FieldTitle } from '@/components/ui/field'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { evidenceById } from '@/components/chat/Evidence'

type Observation = {
  code: string
  company: string
  period: string
  label: string
  unit: string
  value: number | null
}

function observations(run: Run) {
  const result = new Map<string, Observation>()
  const evidence = evidenceById(run.blocks)
  for (const block of run.blocks) {
    if (block.type === 'table') {
      const screening = block.columns.some(column => column.key === 'passed')
      for (const row of block.rows) {
        for (const column of block.columns) {
          result.set(JSON.stringify([row.code, screening ? 'screen' : row.period, column.key]), {
            company:row.name, code:row.code, period:row.as_of ?? row.period, label:column.label,
            unit:column.unit, value:row.values[column.key] ?? null,
          })
        }
      }
    } else if (block.type === 'metric') {
      const source = evidence.get(block.evidence_ids[0])
      if (!source?.code) continue
      result.set(JSON.stringify([source.code, block.label]), {
        company:source.code, code:source.code, period:source.as_of ?? '',
        label:block.label, unit:block.unit, value:block.value,
      })
    }
  }
  return result
}

function display(item?: Observation) {
  if (!item) return '未收录'
  if (item.value === null) return '缺失'
  return `${item.value.toLocaleString('zh-CN', {maximumSignificantDigits:15})} ${item.unit}`
}

export function MetricChanges({ earlier, later }: { earlier: Run; later: Run }) {
  const before = observations(earlier)
  const after = observations(later)
  if (!before.size && !after.size) return null
  const changes = [...new Set([...after.keys(), ...before.keys()])].flatMap(key => {
    const first = before.get(key)
    const second = after.get(key)
    const item = second ?? first
    if (!item || (first && second && first.value === second.value && first.unit === second.unit)) return []
    const period = first && second && first.period !== second.period ? `${first.period} → ${second.period}` : item.period
    return [{ key, item, period, first, second }]
  })
  return <Field className="min-w-0">
    <FieldTitle>指标变化<Badge variant="secondary">{changes.length} 项</Badge></FieldTitle>
    <FieldDescription>财报按同一报告期核对，筛选结果和收盘价按两次快照日期核对。未收录表示该次结果中没有这一项。</FieldDescription>
    {!!changes.length && <div className="max-h-64 overflow-auto">
      <Table className="tabular-nums">
        <TableHeader><TableRow>
          <TableHead>公司</TableHead><TableHead>日期</TableHead><TableHead>指标</TableHead>
          <TableHead className="text-right">前次</TableHead><TableHead className="text-right">后次</TableHead>
        </TableRow></TableHeader>
        <TableBody>{changes.map(({ key, item, period, first, second }) => <TableRow key={key}>
          <TableCell title={item.code}>{item.company}</TableCell>
          <TableCell>{period || '—'}</TableCell>
          <TableCell>{item.label}</TableCell>
          <TableCell className="text-right">{display(first)}</TableCell>
          <TableCell className="text-right">{display(second)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div>}
  </Field>
}
