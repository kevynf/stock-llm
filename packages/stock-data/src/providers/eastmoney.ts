import { z } from 'zod'
import { type MarketCache, type Entry } from '../cache.js'
import { amount, fetchUrl, marketDate, shanghai, units, version } from '../common.js'
import { DataError, type DataProvider, type Result } from '../contracts.js'

const statements = [
  {reports:['GINCOME'],fields:{net_profit:'NETPROFIT',profit_growth:'NETPROFIT_YOY',revenue_growth:'TOTAL_OPERATE_INCOME_YOY'}},
  {reports:['GCASHFLOW','BCASHFLOW','ICASHFLOW','SCASHFLOW'],fields:{operating_cash_flow:'NETCASH_OPERATE'}},
  {reports:['MAINFINADATA'],fields:{roe:'ROEJQ',debt_ratio:'ZCFZL'}},
]

type Statement = {report:string;name:string;published_at:string;updated_at:string;values:Record<string,number|null>}
const responseShape = z.object({result:z.object({pages:z.coerce.number().max(1).optional(),data:z.array(z.record(z.string(),z.unknown()))})})

async function fetchStatements(code:string,start:string,end:string,signal:AbortSignal) {
  const entries = new Map<string,Entry<Statement>>()
  for (const {reports,fields} of statements) {
    for (const suffix of reports) {
      const report = `RPT_F10_FINANCE_${suffix}`
      const url = new URL('https://datacenter-web.eastmoney.com/api/data/v1/get')
      url.search = new URLSearchParams({
        reportName:report,columns:`SECURITY_CODE,SECURITY_NAME_ABBR,NOTICE_DATE,UPDATE_DATE,REPORT_DATE,CURRENCY,${Object.values(fields).join(',')}`,
        filter:`(SECURITY_CODE="${code}")(REPORT_DATE>='${start}')(REPORT_DATE<='${end}')`,
        pageSize:'24',pageNumber:'1',sortColumns:'REPORT_DATE',sortTypes:'-1',
      }).toString()
      const data = await (await fetchUrl(url,signal)).json()
      if (data?.code === 9201) continue
      const parsed = responseShape.safeParse(data)
      if (!parsed.success) throw new DataError(502,`东方财富 ${report} 未返回完整记录`)
      const rows = parsed.data.result.data
      if (!rows.length) continue
      for (const row of rows) {
        if (row.SECURITY_CODE !== code || row.CURRENCY !== 'CNY') continue
        const day = marketDate(row.REPORT_DATE)
        const published = marketDate(row.NOTICE_DATE)
        const updated = marketDate(row.UPDATE_DATE)
        if (!day || !published || !updated || day < start || day > published || published > end || updated > end) continue
        const payload = {report,name:String(row.SECURITY_NAME_ABBR || code),published_at:published,
          updated_at:updated > published ? updated : published,
          values:Object.fromEntries(Object.entries(fields).map(([key,field]) => [key,amount(row[field])]))}
        const hash = version([code,day,payload])
        entries.set(hash,{day,payload,version:hash,fetched_at:new Date().toISOString()})
      }
      break
    }
  }
  return [...entries.values()]
}

function combine(code:string,records:Entry<Statement>[],asOf:string):Result<'financials'> {
  const periods = new Map<string,Map<string,Entry<Statement>>>()
  for (const entry of records) {
    const {day,payload} = entry
    if (!(day <= payload.published_at && payload.published_at <= payload.updated_at && payload.updated_at <= asOf)) continue
    const reports = periods.get(day) ?? new Map<string,Entry<Statement>>()
    const previous = reports.get(payload.report)
    if (!previous || previous.payload.updated_at <= payload.updated_at) reports.set(payload.report,entry)
    periods.set(day,reports)
  }
  let name = code
  const results = [...periods.keys()].sort().reverse().map(period => {
    const entries = [...periods.get(period)!.values()]
    const values:Statement['values'] = Object.fromEntries(Object.keys(units).map(key => [key,null]))
    for (const {payload} of entries) {
      if (name === code) name = payload.name
      Object.assign(values,payload.values)
    }
    return {period,values,units,source:'东方财富 · 合并报表及主要指标',
      published_at:entries.map(item => item.payload.published_at).sort().at(-1)!,
      updated_at:entries.map(item => item.payload.updated_at).sort().at(-1)!,
      version:version(entries.map(item => item.version).sort())}
  })
  return {code,name,periods:results}
}

export function eastMoneyProvider(cache:MarketCache):DataProvider {
  return {id:'东方财富',handlers:{
    financials:({code,as_of},signal) => statementsFor(cache,code,as_of,signal),
    async sources() {
      return [{id:'eastmoney',provider:'东方财富',name:'合并财报和主要指标',status:'available',message:'TypeScript 直连，按披露日期查询'}]
    },
  }}
}

async function statementsFor(cache:MarketCache,code:string,asOf:string,signal:AbortSignal) {
  return cache.serial(`financial:${code}`,signal,async () => {
    const start = `${Number(asOf.slice(0,4))-4}-01-01`
    const entries = await cache.load<Statement>('financial',code,start,asOf)
    const [sync] = await cache.load<{complete:boolean;versions:string[]}>('financial_sync',code,asOf,asOf,
      asOf < shanghai().slice(0,10) ? undefined : 1800)
    const known = new Set(entries.map(entry => entry.version))
    if (sync?.payload.complete && sync.payload.versions.every(hash => known.has(hash))) return combine(code,entries,asOf)
    const incoming = await fetchStatements(code,start,asOf,signal)
    if (incoming.length) {
      const metrics = new Set(incoming.flatMap(entry => Object.keys(entry.payload.values)))
      const receipt = {versions:incoming.map(entry => entry.version),complete:Object.keys(units).every(key => metrics.has(key))}
      await cache.save(code,[...incoming.map(entry => ({...entry,namespace:'financial'})),
        {namespace:'financial_sync',day:asOf,payload:receipt}])
    }
    return combine(code,[...entries,...incoming],asOf)
  })
}
