import type { AgentOptions } from '@stockllm/agent'
import type { Block } from '@stockllm/contracts'
import type { market } from '../market.js'
import { barSummary } from '../research/selection.js'
import { metricNames, type Research } from '../research/study.js'
import { digest, problem } from '../support.js'
import { defaultSize, snapshot, tileDraft, widgetSpec } from './widgets.js'

export function widgetPresenter(study: Research, data: typeof market, add: (block: Block) => Promise<void>): NonNullable<AgentOptions['presentWidget']> {
  const { input, signal } = study
  const presented = new Set<string>()
  return async (options, size) => {
    const spec = widgetSpec.parse({...options,data_mode:study.mode})
    if (['activity','watchlist'].includes(spec.kind) || spec.codes.some(code => input.codes.length && !input.codes.includes(code))) {
      throw problem(422,'磁贴超出本轮研究范围')
    }
    const signature = digest(spec)
    if (presented.has(signature)) return {shown:true}
    if (presented.size >= 6) throw problem(422,'本轮磁贴数量已达上限')
    const defaults = defaultSize(spec)
    const tile = tileDraft.parse({spec,width:size?.width ?? defaults.width,height:size?.height ?? defaults.height})
    const payload = await snapshot(spec,signal,study.asOf,data)
    const evidence_ids:string[] = []
    const label = spec.kind === 'financials' ? metricNames[spec.metric ?? 'operating_cash_flow'] :
      spec.kind === 'disclosures' ? '公告目录' : spec.kind === 'candles' ? 'K 线走势' : '收盘行情'
    for (const code of spec.codes) {
      const rows = payload.rows?.filter(row => !row.code || row.code === code)
      const text = payload.bars ? barSummary(payload.bars) :
        rows?.map(row => `${row.label} ${row.detail} ${row.value ?? ''}${row.unit ?? ''}`).join('\n') || '暂无记录'
      evidence_ids.push(await study.cite({
        id:digest([signature,code,payload.as_of,payload.bars ?? rows,payload.source]).slice(0,16),
        title:`${code} · ${label}`,code,source:payload.source,as_of:payload.as_of,fetched_at:payload.fetched_at,text,
      }))
    }
    await add({type:'widget',tile,snapshot:payload,evidence_ids})
    presented.add(signature)
    return {shown:true,evidence_ids,source:payload.source,as_of:payload.as_of,warning:payload.warning,
      rows:payload.rows,latest:payload.bars?.at(-1),
      range:payload.bars && {calendar_days:spec.days ?? 90,trading_days:payload.bars.length,
        first:payload.bars[0]?.date,last:payload.bars.at(-1)?.date}}
  }
}
