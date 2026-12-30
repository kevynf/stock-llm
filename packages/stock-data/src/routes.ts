import type { Storage } from '@stockllm/contracts/storage'
import { MarketCache } from './cache.js'
import type { PdfReader, SdkQuery } from './common.js'
import { DataError, type DataProvider, type DataRoutes, type Result } from './contracts.js'
import { akToolsQuery } from './providers/aktools.js'
import { baoStockProvider } from './providers/baostock.js'
import { cninfoProvider } from './providers/cninfo.js'
import { eastMoneyProvider } from './providers/eastmoney.js'
import { sinaProvider } from './providers/sina.js'
import { screeningProvider } from './screening/selection.js'
import { stockUniverse } from './screening/universe.js'

type Options = {
  pool?:Storage
  sdk?:SdkQuery
  pdf?:PdfReader
  installed?:(signal:AbortSignal)=>Promise<{akshare:boolean;baostock:boolean;pypdf:boolean}>
  akTools?:{baseUrl:string;token?:string}
  budgetMB:number
  poolSize:number
}

export function nativeRoutes(options:Options):DataRoutes {
  const cache = new MarketCache(options.pool,Math.max(1,options.budgetMB || 512)*1024*1024)
  const unavailable = async ():Promise<never> => { throw new DataError(503,'尚未接入此数据能力所需的 SDK') }
  const sdkQuery = options.sdk ?? unavailable
  const adapter = options.akTools ? 'AKTools' : 'AKShare'
  const ak = options.akTools ? akToolsQuery(options.akTools) : sdkQuery
  const news = cninfoProvider(cache,ak,adapter,options.pdf ?? unavailable)
  const statements = eastMoneyProvider(cache)
  const {prices,history} = baoStockProvider(cache,sdkQuery)
  const {directory,spot} = sinaProvider(cache,ak,adapter)
  const universe = stockUniverse(spot,history,options.poolSize)

  const diagnostics:DataProvider = {id:'数据模块',handlers:{
    async health() { await cache.check(); return {status:'available'} },
    async sources(_,signal):Promise<Result<'sources'>> {
      const sdk = await options.installed?.(signal) ?? {akshare:false,baostock:false,pypdf:false}
      const status = (id:string,provider:string,name:string,ready:boolean) => ({
        id,provider,name,status:ready ? 'available' : 'disabled',
        message:ready ? '已配置，实际可用性以查询结果为准' : '需要数据插件。可使用 Windows 便携版或配置 STOCKLLM_PYTHON。',
      })
      return [status('spot',adapter,'证券目录与行情',!!options.akTools || sdk.akshare),
        status('disclosures',options.akTools ? adapter : '巨潮资讯','巨潮公告目录',true),
        status('bars','BaoStock','不复权日线与交易日历',sdk.baostock),
        status('pdf','pypdf','本地文档文字提取',sdk.pypdf)]
    },
  }}

  return {
    health:diagnostics,
    sources:diagnostics,
    search:directory,
    calendar:prices,
    bars:prices,
    financials:statements,
    disclosures:news,
    'disclosure-page':news,
    selection:screeningProvider(universe,history),
  }
}
