import { useCallback, useState } from 'react'
import { MessageCirclePlus } from 'lucide-react'
import type { Block, Run } from '@stockllm/contracts'
import { formatMetric } from '@/lib/format'
import { PriceChart } from '@/components/PriceChart'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { FollowUp } from './Composer'
import { Citations, type Sources } from './Evidence'
import { SaveWidget } from '@/components/widgets/WidgetContent'

export type FinancialProps = {
  run: Run
  sources: Sources
  ask: (value: FollowUp) => void
}

export function ResearchChart({ block, sources, run, ask }: FinancialProps & { block: Extract<Block, { type: 'chart' }> }) {
  const first = block.points[0].date
  const last = block.points[block.points.length - 1].date
  const [range, setRange] = useState({ from: first, to: last })
  const [manual, setManual] = useState(false)
  const onRangeChange = useCallback((from: string, to: string) => {
    setRange({ from, to })
    setManual(false)
  }, [])
  const valid = range.from >= first && range.to <= last && range.from <= range.to
    && block.points.some(point => point.date >= range.from && point.date <= range.to)
  return <Card size="sm">
    <CardHeader>
      <CardTitle>{block.title} <Citations ids={block.evidence_ids} sources={sources} /></CardTitle>
      <CardDescription>{block.code} · {first} 至 {last} · 缩放图表或输入日期选择追问区间</CardDescription>
    </CardHeader>
    <CardContent>
      <PriceChart data={block.points} onRangeChange={onRangeChange} />
    </CardContent>
    <CardFooter className="flex-wrap gap-3">
      <SaveWidget tile={{width:4,height:2,spec:{kind:'candles',codes:[block.code],data_mode:run.data_mode,
        days:Math.min(365,Math.max(5,Math.ceil((Date.parse(last)-Date.parse(first))/86400000)+1))}}} />
      <FieldGroup className="flex-1 flex-row flex-wrap gap-2">
        {(['from', 'to'] as const).map(key => <Field key={key} orientation="horizontal" className="w-fit" data-invalid={!valid}>
          <FieldLabel htmlFor={`${run.id}-${block.code}-${key}`}>{key === 'from' ? '从' : '至'}</FieldLabel>
          <Input
            type="date"
            id={`${run.id}-${block.code}-${key}`}
            value={range[key]}
            min={first}
            max={last}
            aria-invalid={!valid}
            onChange={event => { setManual(true); setRange({ ...range, [key]: event.target.value }) }}
          />
        </Field>)}
      </FieldGroup>
      <Button variant="outline" size="sm" disabled={!valid} onClick={() => ask({
        run, codes: [block.code], evidenceIds:block.evidence_ids, range,
        selection: `${block.title}（${range.from} 至 ${range.to}）`,
      })}><MessageCirclePlus data-icon="inline-start" />{manual ? '追问所选区间' : '追问可见区间'}</Button>
      {!valid && <p role="alert" className="w-full text-sm text-destructive">请选择包含行情记录的有效日期区间。</p>}
    </CardFooter>
  </Card>
}

export function Metrics({ blocks, sources, run, ask }: FinancialProps & { blocks: Extract<Block, { type: 'metric' }>[] }) {
  return <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
    {blocks.map((block, index) => <Card size="sm" key={index}>
      <CardHeader>
        <CardDescription>{block.label} <Citations ids={block.evidence_ids} sources={sources} /></CardDescription>
        <CardTitle><span className="text-xl tabular-nums">{formatMetric(block.value, block.unit)}</span> {block.unit}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-1">
        {sources.evidence.get(block.evidence_ids[0])?.code && <SaveWidget tile={{width:2,height:1,spec:{
          kind:'quote',codes:[sources.evidence.get(block.evidence_ids[0])!.code!],data_mode:run.data_mode,
        }}} />}
        <Button size="xs" variant="ghost" onClick={() => {
        const codes = new Set(block.evidence_ids.flatMap(id => sources.evidence.get(id)?.code ?? []))
        ask({ run, codes: codes.size ? [...codes] : run.codes, evidenceIds:block.evidence_ids,
          selection: `${block.label}（${formatMetric(block.value, block.unit)} ${block.unit}）` })
      }}><MessageCirclePlus data-icon="inline-start" />追问指标</Button></CardContent>
    </Card>)}
  </div>
}
