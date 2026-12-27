import type { Bar, Strategy } from '@stockllm/contracts'
import { candidateLimit, type Result } from '../contracts.js'

export type ScreenRow = {
  code:string; name:string; price:number; change:number; pe:number; roe:number; profit:number; revenue:number
  debt:number; cash:number; volatility:number; drawdown:number; volumeRatio:number; rsi:number
  listed:number; amount:number; suspended:boolean; risk:boolean; bars:Bar[]; pending?:boolean
  priceDay:string; priceSource:string; marketSource:string; report:Result<'financials'>['periods'][number]
}

export type Exclusion = {code:string;name:string;reason:string}
type Scope = Pick<NonNullable<Result<'selection'>['coverage']>,'method'|'population'|'source'>
export const minimumTradingDays = 120

export function mean(numbers:number[]) {
  return numbers.reduce((sum,value) => sum+value,0)/numbers.length
}

function rating(label:string,pass:boolean,reason:string,fail=false) {
  return {label,state:fail ? 'fail' : pass ? 'pass' : 'concern',reason}
}

function candidate(row:ScreenRow,strategy:Strategy) {
  const {code,name,price,pe,roe,debt,rsi,profit,revenue,cash,volatility,drawdown,volumeRatio,report} = row
  const latest = row.bars.at(-1)!
  const prices = row.bars.map(bar => bar.close)
  const ma20 = mean(prices.slice(-20))
  const ma60 = mean(prices.slice(-60))
  const short = (latest.close/prices.at(-21)!-1)*100
  const long = (latest.close/prices.at(-61)!-1)*100
  const amount = (row.amount/1e8).toFixed(2)+' 亿元'
  const momentum = `20日 ${short.toFixed(2)}% / 60日 ${long.toFixed(2)}%`
  const averages = `MA20 ${ma20.toFixed(2)} / MA60 ${ma60.toFixed(2)}`
  const growth = `利润增速 ${profit.toFixed(1)}% / 营收增速 ${revenue.toFixed(1)}%`
  const disclosure = report.updated_at && report.updated_at !== report.published_at
    ? `${report.published_at} 披露，${report.updated_at} 更新` : `${report.published_at} 披露`
  const risk = `60日年化波动率 ${(volatility*100).toFixed(1)}% / 最大回撤 ${(drawdown*100).toFixed(1)}%`
  const evidence = (title:string,value:string,source=row.marketSource,as_of=latest.date) => ({title,value,source,as_of})
  const checks = strategy === 'trend' ? [
    rating('中短期方向',short > 0 && long > 0,momentum),
    rating('均线结构',price > ma20 && ma20 > ma60,averages),
    rating('成交量确认',volumeRatio >= 0.9 && volumeRatio <= 1.6,`量比 ${volumeRatio.toFixed(2)}`),
    rating('是否过热',rsi < 72,`RSI ${rsi.toFixed(0)}`,rsi >= 80),
    rating('近期风险',drawdown <= 0.18,risk),
  ] : strategy === 'quality' ? [
    rating('盈利能力',roe >= 12,`ROE ${roe.toFixed(1)}%`),
    rating('经营增长',profit > 0 && revenue > 0,growth),
    rating('负债压力',debt < 60,`负债率 ${debt.toFixed(1)}%`),
    rating('现金流质量',cash >= 0.8,`经营现金流与净利润比值 ${cash.toFixed(2)}`),
    rating('估值与趋势',pe <= 55 && price >= ma60,`PE ${pe.toFixed(1)}，60日均线 ${ma60.toFixed(2)}`),
  ] : [
    rating('近期回撤',drawdown <= 0.12,`最大回撤 ${(drawdown*100).toFixed(1)}%`),
    rating('价格波动',volatility <= 0.18,`60日年化波动率 ${(volatility*100).toFixed(1)}%`),
    rating('流动性',true,amount),
    rating('经营稳定',roe >= 10 && profit >= 0,`ROE ${roe.toFixed(1)}%，${growth}`),
    rating('风险事件',debt < 55,`负债率 ${debt.toFixed(1)}%`),
  ]
  return {code,name,price,change_pct:row.change,checks,
    report:{period:report.period,published_at:report.published_at,updated_at:report.updated_at,version:report.version},
    passed:checks.filter(check => check.state === 'pass').length,
    concerns:checks.filter(check => check.state === 'concern').length,
    evidence:[
      evidence('最新价格',`${price.toFixed(2)} 元`,row.priceSource,row.priceDay),
      evidence('均线位置',averages),evidence('阶段涨跌',momentum),evidence('近20日平均成交额',amount),
      evidence('量比',volumeRatio.toFixed(2)),evidence('相对强弱指标',`RSI ${rsi.toFixed(0)}`),
      evidence('市盈率',`PE ${pe.toFixed(1)}`),
      evidence('经营概览',`ROE ${roe.toFixed(1)}% / ${growth} / 负债率 ${debt.toFixed(1)}%（${disclosure}）`,report.source,report.period),
      evidence('现金流质量指标',cash.toFixed(2),report.source,report.period),evidence('价格风险',risk),
    ]}
}

export function screen(rows:ScreenRow[],strategy:Strategy,source:string,asOf:string,excluded:Exclusion[]=[],scope?:Scope):Result<'selection'> {
  const unverified = excluded.length
  const sampled = rows.length+unverified
  const pending = rows.filter(row => row.pending).map(row => row.code)
  const candidates = []
  for (const row of rows) {
    const reason = row.risk || /ST/i.test(row.name) ? '存在 ST、退市整理或其他重大风险标记'
      : row.suspended ? '当前处于停牌状态' : row.listed < minimumTradingDays ? `可核验日线不足 ${minimumTradingDays} 个交易日`
      : row.amount < 5e7 ? '近 20 日平均成交额不足 5000 万元' : undefined
    if (reason) excluded.push({code:row.code,name:row.name,reason})
    else candidates.push(candidate(row,strategy))
  }
  candidates.sort((left,right) => right.passed-left.passed || left.concerns-right.concerns || left.code.localeCompare(right.code))
  return {
    provider:{source,as_of:asOf,fetched_at:new Date().toISOString()},
    coverage:{...(scope ?? {method:'specified',population:sampled}),sampled,unverified,pending,
      omitted:candidates.slice(candidateLimit).map(item => item.code)},
    candidates:candidates.slice(0,candidateLimit),excluded,incomplete:unverified>0 || pending.length>0,
  }
}
