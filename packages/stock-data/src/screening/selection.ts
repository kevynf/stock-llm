import { shanghai, shift, units } from '../common.js'
import { DataError, type DataProvider, type StockQuery } from '../contracts.js'
import { releasedPeriods } from '../periods.js'
import { mean, minimumTradingDays, screen, type Exclusion, type ScreenRow } from './rules.js'
import { requestedCodes, type Security, type Universe } from './universe.js'

export function screeningProvider(universe:Universe):DataProvider {
  async function evaluate(stock:Security,asOf:string,signal:AbortSignal,query:StockQuery):Promise<ScreenRow> {
    const {code,name,quote} = stock
    const start = shift(asOf,-550)
    const {bars,missing_dates,source} = await query('bars',{code,start,as_of:asOf,data_mode:'live'},signal)
    bars.sort((left,right) => left.date.localeCompare(right.date))
    const latest = bars.at(-1)
    const pending = asOf === shanghai().slice(0,10) && missing_dates.includes(asOf) && latest?.date !== asOf
    const firstRequired = bars.length < minimumTradingDays ? bars[0] : bars.at(-61)
    if (!latest || bars.length<61 || !source.source.trim() || source.as_of > asOf || latest.date > source.as_of ||
      bars.some((bar,index) => bar.date < start || bar.date === bars[index-1]?.date || bar.close <= 0 || bar.volume < 0) ||
      missing_dates.some(day => day >= firstRequired!.date && !(pending && day === asOf))) {
      throw new DataError(502,'筛选所需的日线缺失或日期、价格无效')
    }
    if (bars.slice(-20).some(bar => bar.amount == null || bar.amount < 0) || latest.peTTM == null || latest.pctChg == null ||
      !['0','1'].includes(latest.tradestatus ?? '') || !['0','1'].includes(latest.isST ?? '')) {
      throw new DataError(502,'成交额、估值、涨跌幅、交易状态或 ST 标记不完整')
    }
    const current = quote?.day === asOf && (pending || latest.date === asOf) ? quote : undefined
    if (current && current.day === latest.date &&
      (Math.abs(current.price-latest.close) > 0.001 || Math.abs(current.change-latest.pctChg) > 0.00505+1e-9)) {
      throw new DataError(502,`${current.source} 与 ${source.source} 的同日价格或涨跌幅不一致`)
    }
    const financial = await query('financials',{code,as_of:asOf,data_mode:'live'},signal)
    const [period] = releasedPeriods(financial,asOf)
    if (!period || period.values.net_profit === 0 ||
      Object.entries(units).some(([key,unit]) => !Number.isFinite(period.values[key]) || period.units[key] !== unit)) {
      throw new DataError(502,'最新已披露财报无法完整核验或净利润为零')
    }
    const values = period.values as Record<string,number>
    const prices = bars.slice(-61).map(bar => bar.close)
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
    return {code,name:!name || name===code ? financial.name : name,bars,pending,listed:bars.length,suspended:latest.tradestatus!=='1',risk:latest.isST==='1',
      price:current?.price ?? latest.close,change:current?.change ?? latest.pctChg,priceDay:current?.day ?? latest.date,
      marketSource:source.source,priceSource:current?.source ?? source.source,
      amount:mean(bars.slice(-20).map(bar => bar.amount!)),volumeRatio:volume ? latest.volume/volume : 0,
      volatility:Math.sqrt(mean(returns.map(value => (value-average)**2))*252),drawdown,rsi:gains+losses ? 100*gains/(gains+losses) : 50,
      pe:latest.peTTM,roe:values.roe,debt:values.debt_ratio,profit:values.profit_growth,revenue:values.revenue_growth,
      cash:values.operating_cash_flow/values.net_profit,report:period}
  }

  return {id:'股票筛选',handlers:{
    async selection({as_of,strategy,codes},signal,query) {
      const requested = requestedCodes(codes)
      const sample = requested.length ? undefined : await universe(as_of,signal)
      const stocks = sample?.stocks ?? requested.map(code => ({code,name:code}))
      if (!stocks.length) throw new DataError(502,'研究日没有可核验的样本，请选择交易日')
      const rows:ScreenRow[] = []
      const excluded:Exclusion[] = []
      for (const stock of stocks) {
        signal.throwIfAborted()
        try { rows.push(await evaluate(stock,as_of,signal,query)) }
        catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof DataError) || ![404,502].includes(error.statusCode)) throw error
          excluded.push({code:stock.code,name:stock.name,reason:error.message})
        }
      }
      if (!rows.length) throw new DataError(502,`所有样本均无法核验：${excluded[0]?.reason ?? '请检查行情与财报数据源'}`)
      const source = [...new Set(rows.flatMap(row => [row.priceSource,row.marketSource,row.report.source]))].sort().join('、')
      return screen(rows,strategy,source,as_of,excluded,sample?.scope)
    },
  }}
}
