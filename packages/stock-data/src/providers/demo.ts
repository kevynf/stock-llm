import { DataError, type DataProvider, type Result } from '../contracts.js'
import { shift, units, version } from '../common.js'
import { screen } from '../screening/rules.js'

const source = 'StockLLM 示例快照'
const disclosureSource = 'StockLLM 演示数据（模拟，非真实披露）'
const companies = ([
  ['600519','贵州茅台','消费',1672.4,1.2,31.2,24,15.8,12.4,7.2,0.12,0.08],
  ['000858','五粮液','消费',142.8,0.7,22.5,21,12.6,9.8,10.1,0.15,0.11],
  ['600036','招商银行','金融',41.3,-0.3,6.8,16,7.3,5.1,18.2,0.11,0.07],
  ['601318','中国平安','金融',48.6,0.5,8.7,14,6.1,4.8,21,0.13,0.09],
  ['300750','宁德时代','新能源',252.1,2.1,21.4,19,14.2,10.2,29,0.22,0.16],
  ['002594','比亚迪','汽车',308.4,1.4,24.8,17,18.6,15.2,43,0.25,0.18],
  ['600276','恒瑞医药','医药',52.7,-0.4,42.2,13,10.4,8.2,9,0.18,0.13],
  ['000333','美的集团','制造',78.2,0.8,15.9,22,9.6,8.8,34,0.10,0.07],
  ['601899','紫金矿业','资源',20.4,1.9,13.6,18,24,18.1,47,0.24,0.17],
  ['600900','长江电力','公用事业',29.8,0.2,18.3,15,5.4,4.1,28,0.07,0.04],
  ['688981','中芯国际','半导体',88.5,3.4,78,8,28,19,31,0.31,0.22],
  ['002415','海康威视','科技',34.6,-1,19.2,16,3.2,2.4,24,0.19,0.14],
] as const).map(([code,name,sector,price,change,pe,roe,profit,revenue,debt,volatility,drawdown],index) => ({
  code,name,sector,price,change,pe,roe,profit,revenue,debt,volatility,drawdown,
  amount:8e7+index*13e6,cash:(72+index%4*8)/100,volumeRatio:(82+index%5*13)/100,rsi:44+index*4%41,
}))

function company(code:string) {
  const stock = companies.find(item => item.code === code)
  if (!stock) throw new DataError(404,'示例库中没有该证券')
  return stock
}

function history(stock:typeof companies[number],asOf:string) {
  const seed = [...stock.code].reduce((sum,char) => sum+char.charCodeAt(0),0)
  const wave = stock.volatility/8
  const factor = (day:number) => 1+day*(seed%9-2)/1500+Math.sin((day+seed)/7)*wave
  const round = (value:number) => Number(value.toFixed(2))
  let previous = stock.price/factor(90)
  return Array.from({length:90},(_,index) => {
    const offset = 89-index
    const close = round(stock.price*factor(index+1)/factor(90))
    const open = round(previous*(1+Math.sin(seed+offset)*wave*0.08))
    const spread = Math.max(close*0.002,close*wave*(0.08+Math.abs(Math.cos(seed+offset))*0.12))
    previous=close
    return {date:shift(asOf,-offset),open,close,high:round(Math.max(open,close)+spread),
      low:round(Math.max(0.01,Math.min(open,close)-spread)),volume:Math.round(8e6*(1+Math.abs(Math.sin(seed+offset))*1.8))}
  })
}

function financials(code:string,asOf:string):Result<'financials'> {
  const stock = company(code)
  const periods = []
  const current = Number(asOf.slice(0,4))
  for (let year=current;year>current-5;year--) {
    for (const [suffix,delay] of [['12-31',87],['09-30',28],['06-30',50],['03-31',28]] as const) {
      const period = `${year}-${suffix}`
      const published = shift(period,delay)
      if (published > asOf) continue
      const revised = shift(published,7)
      const profit = ((Number(code.slice(-3))+year-1900)*Number(suffix.slice(0,2))+(revised<=asOf ? 1 : 0))*1e6
      const values = {net_profit:profit,operating_cash_flow:Number((profit*stock.cash).toFixed(2)),roe:stock.roe,
        debt_ratio:stock.debt,profit_growth:stock.profit,revenue_growth:stock.revenue}
      periods.push({period,published_at:published,updated_at:revised<=asOf ? revised : published,values,units,
        source:disclosureSource,version:version(['demo',code,period,values])})
    }
  }
  return {code,name:stock.name,periods}
}

export const demo:DataProvider = {
  id:'StockLLM 示例',
  handlers:{
    async search({q}) {
      return companies.filter(item => item.name.includes(q.trim()) || item.code.includes(q.trim()))
    },
    async financials({code,as_of}) { return financials(code,as_of) },
    async calendar({date}) { return {date,trading:![0,6].includes(new Date(date).getUTCDay())} },
    async bars({code,as_of,start}) {
      return {code,bars:history(company(code),as_of).filter(bar => bar.date >= start),
        source:{source,as_of,fetched_at:new Date().toISOString()}}
    },
    async disclosures({code,as_of}) {
      const report = financials(code,as_of)
      const items = report.periods.flatMap(period => [0,7].flatMap(delay => {
        const published = shift(period.published_at,delay)
        if (published > as_of || published < shift(as_of,-180)) return []
        const label = delay ? '报告更正公告' : '报告'
        const hash = version(['demo',code,period.period,label])
        return [{title:`【演示】${report.name} ${period.period} ${label}`,source:disclosureSource,version:hash,
          published_at:published,url:`https://example.invalid/stockllm/demo/${code}/${hash}`}]
      }))
      return {code,items:items.sort((left,right) => right.published_at.localeCompare(left.published_at))}
    },
    async 'disclosure-page'() { throw new DataError(404,'模拟公告没有实际 PDF 正文') },
    async selection({strategy,as_of,codes}) {
      const selected = codes?.length ? codes.map(company) : companies
      return screen(selected.map(stock => ({...stock,bars:history(stock,as_of),risk:false,suspended:false,listed:600,
        marketSource:source,priceSource:source,priceDay:as_of,period:financials(stock.code,as_of).periods[0].period,
        financialSource:disclosureSource})),strategy,source,as_of)
    },
  },
}
