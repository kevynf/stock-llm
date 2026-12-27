import type { Bar, Block, Evidence, RunInput } from '@stockllm/contracts'
import { problem } from '../support.js'

export function visibleAsOf(item: Evidence, asOf: string) {
  return ![item.as_of,item.published_at,item.updated_at,item.period].some(day => day && day > asOf)
}

export function barSummary(bars: Bar[]) {
  const last = bars.at(-1)
  if (!last) throw problem(422,'所选区间没有可核验的行情')
  return `${bars[0].date} 至 ${last.date}，最后收盘 ${last.close} 元，共 ${bars.length} 条日线。`
}

export function selectSnapshot(blocks: Block[], input: RunInput, asOf: string) {
  const ids = new Set(input.source_evidence_ids)
  const range = input.source_range
  const evidence = new Map<string, Evidence>()
  for (const block of blocks) {
    if (block.type !== 'evidence') continue
    const item = block.evidence
    if (item.document_id || (ids.size && !ids.has(item.id))) continue
    if (input.codes.length && item.code && !input.codes.includes(item.code)) continue
    if (!visibleAsOf(item,asOf)) continue
    evidence.set(item.id, item)
  }
  if (!ids.size) return { evidence:[...evidence.values()].slice(0,20), blocks:[] as Block[] }
  if (ids.size !== evidence.size || input.codes.some(code => ![...evidence.values()].some(item => item.code === code))) {
    throw problem(422,'所选依据不在原研究的公司或日期范围内，请重新选择')
  }

  const selected: Block[] = []
  const within = (references: string[]) => references.length > 0 && references.every(id => ids.has(id))
  function selectBars(original:Bar[],interval:NonNullable<RunInput['source_range']>,sourceId:string) {
    const bars = original.filter(point => point.date >= interval.from && point.date <= interval.to)
    if (!bars.length || interval.from < original[0].date || interval.to > original[original.length-1].date) {
      throw problem(422,'所选日期超出了原始行情图的范围')
    }
    const source = evidence.get(sourceId)!
    evidence.set(sourceId,{...source,as_of:bars[bars.length-1].date,text:barSummary(bars)})
    return bars
  }
  for (const block of blocks) {
    if (block.type === 'widget' && block.evidence_ids && within(block.evidence_ids)) {
      const {codes,data_mode} = block.tile.spec
      if (data_mode !== input.data_mode || block.snapshot.as_of > asOf ||
        codes.length !== input.codes.length || codes.some(code => !input.codes.includes(code))) {
        throw problem(422,'所选磁贴与本轮证券、日期或数据来源不一致')
      }
      if (!range) selected.push(block)
      else if (block.snapshot.bars?.length) {
        const bars = selectBars(block.snapshot.bars,range,block.evidence_ids[0])
        selected.push({...block,snapshot:{...block.snapshot,bars,as_of:bars[bars.length-1].date}})
      }
    } else if (range && block.type === 'chart' && block.code === input.codes[0] && within(block.evidence_ids)) {
      selected.push({...block,points:selectBars(block.points,range,block.evidence_ids[0])})
    } else if (!range && block.type === 'table') {
      const rows = block.rows.filter(row => input.codes.includes(row.code) && within(row.evidence_ids))
      if (rows.length) selected.push({...block,rows})
    } else if (!range && block.type === 'metric' && within(block.evidence_ids)) {
      selected.push(block)
    }
  }
  if (range && (selected.length !== 1 || evidence.size !== 1)) throw problem(422,'所选区间须来自一张行情图')
  return { evidence:[...evidence.values()], blocks:selected }
}
