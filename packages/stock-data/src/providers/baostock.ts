import type { Bar } from '@stockllm/contracts'
import type { Entry, MarketCache } from '../cache.js'
import { amount, days, gaps, marketDate, shanghai, type SdkQuery } from '../common.js'
import { DataError, type DataProvider } from '../contracts.js'

type Daily = Bar & {amount:number|null;pctChg:number|null;peTTM:number|null;tradestatus:string;isST:string}
const fields = 'date,code,open,high,low,close,volume,amount,tradestatus,pctChg,peTTM,isST'
const dailySource = 'BaoStock · 不复权日线'

export function baoStockProvider(cache:MarketCache,query:SdkQuery) {
  function tradingDays(start:string,end:string,signal:AbortSignal) {
    return cache.serial('calendar',signal,async () => {
      const dates = days(start,end)
      const stored = await cache.load<{trading:boolean}>('calendar','CN',start,end,30*86400)
      const available = new Map(stored.map(item => [item.day,item.payload.trading]))
      for (const group of gaps(dates,available)) {
        const first = group[0], last = group.at(-1)!
        const response = await query('calendar',{start_date:first,end_date:last},signal)
        for (const row of response) {
          const day = marketDate(row.calendar_date)
          if (day && day >= first && day <= last && (row.is_trading_day === '1' || row.is_trading_day === '0')) {
            available.set(day,row.is_trading_day === '1')
          }
        }
        if (group.some(day => !available.has(day))) throw new DataError(502,'BaoStock 交易日历覆盖不完整')
        await cache.save('CN',group.map(day => ({namespace:'calendar',day,payload:{trading:available.get(day)}})))
      }
      return dates.filter(day => available.get(day))
    })
  }

  function bars(code:string,start:string,end:string,signal:AbortSignal) {
    return cache.serial(`bars:${code}`,signal,async () => {
      const trading = await tradingDays(start,end,signal)
      const entries = await cache.load<Daily>('bars',code,start,end)
      const available = new Map<string,Entry<Daily>>()
      for (const entry of entries) {
        const fetched = shanghai(new Date(entry.fetched_at))
        if (fetched.slice(0,10) === entry.day && fetched.slice(11,16) < '15:10' && Date.now()-Date.parse(entry.fetched_at) >= 60000) continue
        available.set(entry.day,entry)
      }
      const symbol = `${/^[569]/.test(code) ? 'sh' : 'sz'}.${code}`
      for (const group of gaps(trading,available)) {
        const first = group[0], last = group.at(-1)!
        const response = await query('bars',{code:symbol,fields,start_date:first,end_date:last,frequency:'d',adjustflag:'3'},signal)
        for (const row of response) {
          const day = marketDate(row.date)
          if (row.code !== symbol || !day || day < first || day > last) continue
          const open=amount(row.open),close=amount(row.close),high=amount(row.high),low=amount(row.low),volume=amount(row.volume)
          if (!open || !close || !low || !high || low<=0 || volume===null || volume<0 ||
            low>Math.min(open,close) || high<Math.max(open,close)) continue
          const payload = {date:day,open,close,high,low,volume,amount:amount(row.amount),pctChg:amount(row.pctChg),
            peTTM:amount(row.peTTM),tradestatus:String(row.tradestatus),isST:String(row.isST)}
          available.set(day,{day,payload,version:'',fetched_at:new Date().toISOString()})
        }
        await cache.save(code,group.flatMap(day => available.has(day) ? [{namespace:'bars',...available.get(day)!}] : []))
      }
      const covered = trading.flatMap(day => available.get(day) ?? [])
      const latest = covered.at(-1)
      if (!latest && trading.length) throw new DataError(502,'指定区间内没有可核验的日线')
      return {code,bars:covered.map(entry => entry.payload),missing_dates:trading.filter(day => !available.has(day)),
        source:{source:dailySource,as_of:latest?.day ?? end,fetched_at:latest?.fetched_at ?? new Date().toISOString()}}
    })
  }

  async function history(day:string,signal:AbortSignal) {
    const [stored] = await cache.load<{stocks:{code:string;name:string}[]}>('universe','CN',day,day)
    if (stored) return stored.payload.stocks
    const results = await query('universe',{day},signal)
    const stocks = results.flatMap(row => String(row.tradeStatus)==='1' && /^(sh\.6|sz\.[03])\d{5}$/.test(String(row.code))
      ? [{code:String(row.code).slice(3),name:String(row.code_name ?? '')}] : [])
      .sort((left,right) => left.code.localeCompare(right.code)).slice(0,50)
    if (stocks.length) await cache.save('CN',[{namespace:'universe',day,payload:{stocks}}])
    return stocks
  }

  const prices:DataProvider = {
    id:'BaoStock',
    handlers:{
      async calendar({date},signal) { return {date,trading:(await tradingDays(date,date,signal)).length > 0} },
      bars:({code,start,as_of},signal) => bars(code,start,as_of,signal),
    },
  }
  return {prices,history}
}
