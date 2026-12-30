import { z } from 'zod'
import type { TileDraft, WidgetSnapshot, WidgetSpec } from '@stockllm/contracts'
import { storage } from '@stockllm/database'
import { latestCommon, releasedPeriods, type Result } from '@stockllm/stock-data'
import { symbol } from '../config.js'
import { market } from '../market.js'
import { problem, shanghaiDate } from '../support.js'

export const widgetSpec = z.strictObject({
  kind:z.enum(['quote','candles','financials','disclosures','watchlist','activity']),
  codes:z.array(symbol).max(6),
  data_mode:z.literal('live'),
  days:z.number().int().min(5).max(365).optional(),
  metric:z.enum(['net_profit','operating_cash_flow','roe','debt_ratio','profit_growth','revenue_growth']).optional(),
}).refine(value => {
  if (new Set(value.codes).size !== value.codes.length) return false
  if (value.metric !== undefined && value.kind !== 'financials') return false
  if (value.days !== undefined && value.kind !== 'quote' && value.kind !== 'candles') return false
  if (value.kind === 'activity' || value.kind === 'watchlist') return !value.codes.length
  return value.kind === 'financials' ? value.codes.length > 0 : value.codes.length === 1
})

export const tileDraft = z.strictObject({
  title:z.string().trim().min(1).max(56).optional(),
  width:z.number().int().min(1).max(6),
  height:z.number().int().min(1).max(4),
  spec:widgetSpec,
})

export function defaultSize(spec: WidgetSpec): Pick<TileDraft,'width'|'height'> {
  if (spec.kind === 'quote') return {width:2,height:1}
  return {width:spec.kind === 'candles' ? 4 : 3,height:2}
}

export async function snapshot(spec: WidgetSpec, signal: AbortSignal, asOf = shanghaiDate(), data = market): Promise<WidgetSnapshot> {
  const base = {as_of:asOf, fetched_at:new Date().toISOString()}
  const [code] = spec.codes
  const params = {code,as_of:asOf,data_mode:spec.data_mode}
  if (spec.kind === 'activity') {
    const {rows:items} = await storage.query<{label:string;detail:string;chat_id:string;run_id:string}>(`
      SELECT n.title AS label,n.created_at AS detail,r.chat_id,n.run_id FROM app.notifications n
      JOIN app.runs r ON n.run_id=r.id
      WHERE r.chat_id IN (SELECT id FROM app.threads WHERE deleted_at IS NULL) ORDER BY n.created_at DESC LIMIT 15`)
    return {...base,source:'研究动态',rows:items}
  }
  if (spec.kind === 'watchlist') {
    const {rows:items} = await storage.query<{name:string;code:string;note:string}>('SELECT * FROM app.watchlist ORDER BY code')
    return {...base,source:'我的自选股',rows:items.map(item => ({
      label:`${item.name} ${item.code}`,detail:item.note || '暂无备注',
    }))}
  }
  if (spec.kind === 'disclosures') {
    const result = await data.query('disclosures',params,signal)
    const items = result.items.filter(item => item.published_at <= asOf && /^https?:\/\//i.test(item.url))
      .sort((left,right) => right.published_at.localeCompare(left.published_at)).slice(0,15)
    return {...base,source:items[0]?.source || '公告目录',rows:items.map(item => ({
      label:item.title,detail:item.published_at,url:item.url,
    }))}
  }
  if (spec.kind === 'financials') {
    const metric = spec.metric ?? 'operating_cash_flow'
    const reports: Result<'financials'>[] = []
    for (const symbol of spec.codes) {
      const report = await data.query('financials',{...params,code:symbol},signal)
      reports.push({...report,periods:releasedPeriods(report,asOf)})
    }
    const common = latestCommon(reports)
    if (!common) throw problem(422,'所选公司暂无共同可核验的报告期')
    const sources = new Set<string>()
    const rows = reports.flatMap(report => report.periods.filter(period => reports.length > 1
      ? period.period === common : period.period.endsWith('-12-31') || period.period === common)
      .slice(0,5).map(period => {
        sources.add(period.source)
        return {label:report.name,code:report.code,detail:period.period,value:period.values[metric] ?? null,unit:period.units[metric]}
      }))
    const units = new Set(rows.filter(row => row.value !== null).map(row => row.unit))
    if (units.size > 1 || [...units].some(unit => !unit)) throw problem(502,'财务指标单位缺失或不一致')
    const missing = rows.filter(row => row.detail === common && row.value == null).map(row => row.code)
    return {...base,source:[...sources].join('、'),rows,
      warning:missing.length ? `${missing.join('、')} 在 ${common} 缺少该指标` : undefined}
  }
  const first = new Date(asOf)
  first.setUTCDate(first.getUTCDate() - (spec.days ?? 90) + 1)
  const start = first.toISOString().slice(0,10)
  const result = await data.query('bars',{...params,start},signal)
  const bars = result.bars.filter(item => item.date >= start && item.date <= asOf)
    .sort((left,right) => left.date.localeCompare(right.date))
  const last = bars.at(-1)
  if (!last) throw problem(404,'所选时间范围没有行情')
  if (new Set(bars.map(point => point.date)).size !== bars.length) throw problem(502,'行情包含重复交易日')
  return {bars,source:result.source.source,as_of:last.date,fetched_at:result.source.fetched_at,
    warning:result.missing_dates.length ? `缺少 ${result.missing_dates.length} 个交易日的数据` : undefined}
}
