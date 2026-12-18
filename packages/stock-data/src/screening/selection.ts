import { shift, units } from '../common.js'
import { DataError, type DataProvider, type StockQuery } from '../contracts.js'
import { mean, screen, type Exclusion, type ScreenRow } from './rules.js'
import type { Security, Universe } from './universe.js'

export function screeningProvider(universe:Universe):DataProvider {
  async function evaluate(stock:Security,asOf:string,signal:AbortSignal,query:StockQuery):Promise<ScreenRow> {
    const {code,name,quote} = stock
    const {bars,missing_dates,source} = await query('bars',{code,start:shift(asOf,-550),as_of:asOf,data_mode:'live'},signal)
    bars.sort((left,right) => left.date.localeCompare(right.date))
    const latest = bars.at(-1)
    if (!latest || bars.length<60 || missing_dates.some(day => day>=bars.at(-60)!.date && day<asOf) ||
      bars.slice(-20).some(bar => bar.amount == null) || latest.peTTM == null || latest.pctChg == null ||
      !['0','1'].includes(latest.tradestatus ?? '') || !['0','1'].includes(latest.isST ?? '')) {
      throw new DataError(502,'筛选需要完整日线、成交额、估值、涨跌幅、交易状态及 ST 标记')
    }
    const financial = await query('financials',{code,as_of:asOf,data_mode:'live'},signal)
    const period = financial.periods.filter(item => item.period <= item.published_at && item.published_at <= asOf &&
      (!item.updated_at || item.updated_at <= asOf)).sort((left,right) => right.period.localeCompare(left.period))
      .find(item => Object.entries(units).every(([key,unit]) => Number.isFinite(item.values[key]) && item.units[key] === unit) && item.values.net_profit !== 0)
    if (!period) throw new DataError(502,'没有可完整核验的报告期')
    const values = period.values as Record<string,number>
    const current = quote && quote.day <= asOf && quote.day >= latest.date ? quote : undefined
    const conflict = current && current.day === latest.date && (Math.abs(current.price-latest.close)>0.001 || Math.abs(current.change-latest.pctChg)>0.001)
    const prices = bars.slice(-60).map(bar => bar.close)
    const changes = prices.slice(1).map((price,index) => price-prices[index])
    const gains = changes.slice(-14).reduce((total,value) => total+Math.max(value,0),0)
    const losses = changes.slice(-14).reduce((total,value) => total+Math.max(-value,0),0)
    const returns = changes.map((value,index) => value/prices[index])
    const average = mean(returns)
    const volume = mean(bars.slice(-20).map(bar => bar.volume))
    let peak=0,drawdown=0
    for (const price of prices) {
      peak=Math.max(peak,price)
      drawdown=Math.max(drawdown,(peak-price)/peak)
    }
    return {code,name:name===code ? financial.name : name,bars,listed:bars.length,suspended:latest.tradestatus!=='1',risk:latest.isST==='1',
      price:current?.price ?? latest.close,change:current?.change ?? latest.pctChg,priceDay:current?.day ?? latest.date,
      marketSource:source.source,priceSource:current ? `${current.source}${conflict ? ' · 与同日日线不一致' : ''}` : source.source,
      amount:mean(bars.slice(-20).map(bar => bar.amount!)),volumeRatio:volume ? latest.volume/volume : 0,
      volatility:Math.sqrt(mean(returns.map(value => (value-average)**2))*252),drawdown,rsi:losses ? 100-100/(1+gains/losses) : 100,
      pe:latest.peTTM,roe:values.roe,debt:values.debt_ratio,profit:values.profit_growth,revenue:values.revenue_growth,
      cash:values.operating_cash_flow/values.net_profit,period:period.period,financialSource:period.source}
  }

  return {id:'股票筛选',handlers:{
    async selection({as_of,strategy,codes},signal,query) {
      const stocks = codes?.length
        ? codes.map(code => ({code,name:code}))
        : await universe(as_of,signal)
      if (!stocks.length) throw new DataError(502,'研究日没有可核验的样本，请选择交易日')
      const rows:ScreenRow[] = []
      const excluded:Exclusion[] = []
      for (const stock of stocks) {
        signal.throwIfAborted()
        try { rows.push(await evaluate(stock,as_of,signal,query)) }
        catch (error) {
          signal.throwIfAborted()
          if (error instanceof DataError && error.statusCode === 503) throw error
          excluded.push({code:stock.code,name:stock.name,reason:error instanceof DataError ? error.message : '无法核验数据'})
        }
      }
      if (!rows.length) throw new DataError(502,`所有样本均无法核验：${excluded[0]?.reason ?? '请检查行情与财报数据源'}`)
      const source = [...new Set(rows.flatMap(row => [row.priceSource,row.marketSource,row.financialSource]))].join('、')
      const incomplete = excluded.length > 0
      return {...screen(rows,strategy,source,as_of,excluded),incomplete}
    },
  }}
}
