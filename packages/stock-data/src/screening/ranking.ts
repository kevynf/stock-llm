import type { Strategy } from '@stockllm/contracts'

export const screeningMetrics = {
  max_drawdown_60d: ['60日收盘最大回撤', '%', 'asc'],
  volatility_60d: ['60日年化波动率', '%', 'asc'],
  return_20d: ['20日涨跌幅', '%', 'desc'],
  return_60d: ['60日涨跌幅', '%', 'desc'],
  volume_ratio_20d: ['成交量/20日均量', '倍', 'desc'],
  from_high_60d: ['收盘较60日盘中高点涨跌幅', '%', 'desc'],
  ma20: ['20日均价', '元'],
  ma60: ['60日均价', '元'],
  rsi14: ['14日RSI', ''],
  amount_20d: ['20日平均成交额', '亿元', 'desc'],
  roe: ['净资产收益率', '%', 'desc'],
  debt_ratio: ['资产负债率', '%', 'asc'],
  profit_growth: ['利润增速', '%', 'desc'],
  revenue_growth: ['营收增速', '%', 'desc'],
  cash_coverage: ['经营现金流/净利润', '倍', 'desc'],
  pe_ttm: ['市盈率TTM', '倍'],
} as const

type Candidate = {
  code: string
  passed: number
  checks: {state:string}[]
  metrics: Record<string,number>
  trading_day: string
  report?: {period:string}
}

const dimensions = {
  trend: ['return_20d','return_60d','volume_ratio_20d','max_drawdown_60d','volatility_60d','from_high_60d','ma20','ma60','rsi14'],
  stability: ['max_drawdown_60d','volatility_60d','amount_20d','roe','profit_growth','debt_ratio'],
  quality: ['roe','profit_growth','revenue_growth','debt_ratio','cash_coverage','pe_ttm','ma60'],
} as const

export function screeningSummary(rows:Ranked[],strategy:Strategy) {
  const metrics = dimensions[strategy].map(key => {
    const [label,unit,order] = screeningMetrics[key]
    return {key,label,unit,order}
  })
  const comparisons = metrics.flatMap(({key,label,order,unit}) => {
    if (!order || !rows.length || rows.some(row => row.ranks[key] == null)) return []
    const sorted = [...rows].sort((a,b) => a.ranks[key] - b.ranks[key])
    const format = (row:Ranked) => row.name + ' ' + displayMetric(key,row.metrics[key]) + unit
    const direction = order === 'asc' ? '从小到大' : '从大到小'
    const groups = new Map<number,string[]>()
    for (const row of sorted) {
      const rank = row.ranks[key]
      const group = groups.get(rank) ?? []
      group.push(format(row))
      groups.set(rank,group)
    }
    return [label + '（' + direction + '）：' + [...groups].map(([rank,items]) => rank + '. ' + items.join(' 并列 ')).join('；')]
  })
  return {metrics,comparisons}
}

type Ranked = Pick<Candidate,'metrics'> & { name:string; ranks:Record<string,number> }

export function displayMetric(key:string,value:number) {
  if (key === 'cash_coverage' || (value !== 0 && Math.abs(value) < 0.01)) return Number(value.toPrecision(5))
  return Number(value.toFixed(2))
}

export function rankCandidates<T extends Candidate>(rows:T[],strategy:Strategy,limit:number) {
  const sameDay = new Set(rows.map(row => row.trading_day)).size <= 1
  const samePeriod = new Set(rows.map(row => row.report?.period)).size <= 1
  const failed = (row:T) => row.checks.filter(check => check.state === 'fail').length
  const criteria = [
    { label:'通过项多', compare:(a:T,b:T) => b.passed - a.passed },
    { label:'失败项少', compare:(a:T,b:T) => failed(a) - failed(b) },
  ]
  if (sameDay && strategy === 'stability') criteria.push(
    { label:'同分时最大回撤小', compare:(a,b) => a.metrics.max_drawdown_60d - b.metrics.max_drawdown_60d },
    { label:'同分且回撤相同时波动率低', compare:(a,b) => a.metrics.volatility_60d - b.metrics.volatility_60d },
  )
  const order = (a:T,b:T) => {
    for (const {compare} of criteria) {
      const difference = compare(a,b)
      if (difference) return difference
    }
    return 0
  }
  const ordered = [...rows].sort((a,b) => order(a,b) || a.code.localeCompare(b.code))
  let rank = 0
  return ordered.map((row,index) => {
    if (!index || order(ordered[index-1],row)) rank = index + 1
    const ranks:Record<string,number> = {}
    for (const [key,[,,direction]] of Object.entries(screeningMetrics)) {
      const value = row.metrics[key]
      if (!direction || value == null) continue
      const financial = ['roe','debt_ratio','profit_growth','revenue_growth','cash_coverage'].includes(key)
      if (financial ? !samePeriod : !sameDay) continue
      ranks[key] = 1 + rows.filter(other => direction === 'asc'
        ? other.metrics[key] < value : other.metrics[key] > value).length
    }
    const next = index+1 < limit ? ordered[index+1] : undefined
    const reason = next && criteria.find(({compare}) => compare(row,next))?.label
    const comparison = next ? reason ? `因${reason}，排在${next.code}之前` : `与${next.code}并列` : undefined
    return {...row,rank,ranks,comparison}
  })
}
