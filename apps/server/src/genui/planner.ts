import { z } from 'zod'
import { planWidgets } from '@stockllm/agent'
import type { Mode, TileDraft, WidgetKind, WidgetMetric } from '@stockllm/contracts'
import { apiKey, getPreferences, symbol } from '../config.js'
import { market } from '../market.js'
import { problem } from '../support.js'
import { defaultSize, tileDraft, widgetSpec } from './widgets.js'

const candidates = z.array(z.strictObject({
  kind:widgetSpec.shape.kind,
  codes:z.array(symbol).max(6).default([]),
  names:z.array(z.string().trim().min(2).max(24)).max(6).optional(),
  days:widgetSpec.shape.days,
  metric:widgetSpec.shape.metric,
  width:tileDraft.shape.width.optional(),
  height:tileDraft.shape.height.optional(),
})).min(1).max(6)

const metrics: [RegExp,WidgetMetric][] = [
  [/现金流/,'operating_cash_flow'],[/资产负债|负债率/,'debt_ratio'],[/净资产收益率|roe/i,'roe'],
  [/营收增速|收入增长/,'revenue_growth'],[/利润增速|利润增长/,'profit_growth'],[/净利润|盈利/,'net_profit'],
]

function symbols(text:string) {
  return [...new Set(text.match(/(?<!\d)\d{6}(?!\d)/g) ?? [])]
}

function localPlan(text: string, fallback:string[]) {
  const explicit = symbols(text)
  const codes = explicit.length ? explicit : fallback
  const size = text.match(/(\d+)\s*[xX×*＊]\s*(\d+)/)
  const period = text.match(/(\d+|[一二两三四五六七八九十半])\s*(天|日|周|个月|月|年)/)
  const amount = period?.[1].replace('两','二')
  const count = amount === '半' ? 0.5 : Number(amount) || '零一二三四五六七八九十'.indexOf(amount ?? '')
  const days = period ? Math.round(count * (period[2] === '年' ? 365 : period[2].includes('月') ? 30 : period[2] === '周' ? 7 : 1)) : undefined
  const kinds: {kind:WidgetKind;metric?:WidgetMetric}[] = []
  if (/自选/.test(text)) kinds.push({kind:'watchlist'})
  if (/研究动态|工作台动态|通知|提醒|^动态$/.test(text)) kinds.push({kind:'activity'})
  if (/公告|披露/.test(text)) kinds.push({kind:'disclosures'})
  if (/K\s*线|走势|日线|蜡烛图/i.test(text)) kinds.push({kind:'candles'})
  if (/收盘|最新价|报价|现价/.test(text) || (!kinds.some(item => item.kind === 'candles') && /行情|股价/.test(text))) kinds.push({kind:'quote'})
  for (const [pattern,metric] of metrics) if (pattern.test(text.replace(/净利润增速|净利润增长/g,'利润增速'))) kinds.push({kind:'financials',metric})
  if (!kinds.length && /财报|财务/.test(text)) kinds.push({kind:'financials',metric:'operating_cash_flow'})
  return kinds.flatMap(item => {
    const local = item.kind === 'watchlist' || item.kind === 'activity'
    const groups = local ? [[]] : item.kind === 'financials' || !codes.length ? [codes] : codes.map(code => [code])
    return groups.map(group => ({
      ...item,codes:group,days:item.kind === 'candles' || item.kind === 'quote' ? days : undefined,
      width:size ? Number(size[1]) : undefined,height:size ? Number(size[2]) : undefined,
    }))
  })
}

function localTiles(prompt:string,scope:string[]) {
  const codes = symbols(prompt)
  const fallback = codes.length ? codes : scope
  const clauses:string[] = []
  for (const part of prompt.split(/(?:[，,；;。\n]|以及|和|、)\s*(?=(?:再加|再来|再给我)?\s*(?:\d{6}(?!\d)|自选|研究动态))/)) {
    const previous = clauses.at(-1)
    if (previous && !localPlan(previous,fallback).length) clauses[clauses.length-1] += `、${part}`
    else clauses.push(part)
  }
  return clauses.flatMap(clause => localPlan(clause,fallback))
}

export async function designTiles(prompt: string, mode: Mode, signal: AbortSignal, scope:string[] = [], data = market): Promise<TileDraft[]> {
  const preferences = await getPreferences()
  const key = preferences.key_configured ? await apiKey(preferences.base_url) : ''
  const raw = key ? await planWidgets({
    model:preferences.model,baseUrl:preferences.base_url,apiKey:key,signal,
  },prompt) : localTiles(prompt,scope)
  const parsed = candidates.safeParse(raw)
  if (!parsed.success) throw problem(422,'请核对磁贴类型和参数，例如“600519 近90天K线 4×2”。一次最多6张，宽1至6格，高1至4格，行情范围5至365天。')
  const allowed = new Set([...symbols(prompt),...scope])
  const tiles: TileDraft[] = []
  for (const candidate of parsed.data) {
    const {width,height,names,...fields} = candidate
    const codes = new Set(fields.codes)
    if (fields.codes.some(code => !allowed.has(code))) throw problem(422,'请提供证券代码，以免使用错误的公司。')
    for (const name of names ?? []) {
      if (!prompt.includes(name)) throw problem(422,'无法确认公司名称，请提供证券代码。')
      const matches = await data.query('search',{q:name,data_mode:mode},signal)
      const exact = matches.filter(item => item.name === name)
      if (exact.length !== 1) throw problem(422,`无法唯一确定“${name}”，请使用六位证券代码。`)
      codes.add(exact[0].code)
    }
    const checked = widgetSpec.safeParse({...fields,codes:[...codes],data_mode:mode})
    if (!checked.success) throw problem(422,'请核对六位证券代码和参数。行情和公告每张一家，财务指标最多六家。')
    const spec = checked.data
    if (scope.length && spec.codes.some(code => !scope.includes(code))) throw problem(422,'磁贴超出本轮研究范围')
    const size = defaultSize(spec)
    tiles.push({spec,width:width ?? size.width,height:height ?? size.height})
  }
  return tiles
}
