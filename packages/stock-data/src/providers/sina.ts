import type { MarketCache } from '../cache.js'
import { amount, shanghai, type RecordRow, type SdkQuery } from '../common.js'
import { DataError, type DataProvider } from '../contracts.js'

function spotPrice(spot:RecordRow,local:string,source:string) {
  const clock = String(spot.时间戳 ?? '')
  const price = amount(spot.最新价),prior = amount(spot.昨收),change=amount(spot.涨跌幅)
  if (!price || !prior || price <= 0 || prior <= 0 || change === null || Math.abs((price/prior-1)*100-change)>0.05 ||
    [spot.今开,spot.成交量,spot.成交额].some(field => (amount(field) ?? 0) <= 0) ||
    !/^\d{2}:\d{2}:\d{2}$/.test(clock) || clock<'09:30:00' || local.slice(11)<'09:30:00' ||
    [0,6].includes(new Date(local.slice(0,10)).getUTCDay())) return
  return {price,change,source,day:local.slice(0,10)}
}

export function sinaProvider(cache:MarketCache,ak:SdkQuery,adapter:string) {
  function spot(signal:AbortSignal) {
    return cache.serial('spot',signal,async () => {
      const now = shanghai()
      const day = now.slice(0,10)
      const [saved] = await cache.load<{records:RecordRow[]}>('spot','CN',day,day,60)
      const records = saved?.payload.records ?? await ak('spot',{},signal)
      if (!records.length || !['代码','名称','最新价','涨跌幅','昨收','今开','成交量','成交额','时间戳'].every(key => key in records[0])) {
        throw new DataError(502,'新浪 A 股行情字段缺失')
      }
      if (!saved) await cache.save('CN',[{namespace:'spot',day,payload:{records}}])
      const local = shanghai(new Date(saved?.fetched_at ?? Date.now()))
      return records.flatMap(row => {
        const code = String(row.代码).replace(/^(?:sh|sz)\.?/,'')
        if (!/^[036]\d{5}$/.test(code)) return []
        return [{
          code,
          name:String(row.名称 || code),
          amount:amount(row.成交额) ?? 0,
          price:amount(row.最新价) ?? 0,
          quote:spotPrice(row,local,adapter),
        }]
      })
    })
  }

  const directory:DataProvider = {id:adapter,handlers:{
    async search({q},signal) {
      const stocks = await spot(signal)
      return stocks.filter(item => item.code.includes(q) || item.name.toLowerCase().includes(q.toLowerCase())).slice(0,20)
    },
  }}
  return {directory,spot}
}
