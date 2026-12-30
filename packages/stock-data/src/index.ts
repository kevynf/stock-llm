import { DataError, shapes, type Capability, type DataRoutes, type Queries, type Result } from './contracts.js'
import { marketDate } from './common.js'

export { DataError, type Capability, type DataProvider, type DataRoutes, type Queries, type Result } from './contracts.js'
export { akToolsProvider } from './providers/aktools.js'
export { nativeRoutes } from './routes.js'
export { screeningSummary, displayMetric } from './screening/ranking.js'
export { latestCommon, releasedPeriods } from './periods.js'
export type { SdkQuery } from './common.js'
export { mcpMarketProvider } from './providers/mcp.js'

export function createStockData(live:DataRoutes) {
  const routes = {...live}
  const providers = new Set(Object.values(routes))
  for (const kind of Object.keys(shapes) as Capability[]) {
    if (!routes[kind]?.handlers[kind]) throw new DataError(503,`未配置 ${kind} 数据源`)
  }

  async function query<Kind extends Capability>(
    kind: Kind, params: Queries[Kind], signal?: AbortSignal,
  ): Promise<Result<Kind>> {
    const timeout = AbortSignal.timeout(kind === 'health' ? 3000 : 120000)
    const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
    if (('code' in params && !/^\d{6}$/.test(params.code)) ||
      ('codes' in params && params.codes?.some(code => !/^\d{6}$/.test(code))) ||
      ('as_of' in params && marketDate(params.as_of) !== params.as_of) ||
      ('date' in params && marketDate(params.date) !== params.date) ||
      ('start' in params && marketDate(params.start) !== params.start)) {
      throw new DataError(422,'证券代码或查询日期无效')
    }
    if (params.data_mode !== undefined && params.data_mode !== 'live') throw new DataError(422,'数据来源已停用')
    const provider = routes[kind]
    const handler = provider.handlers[kind]
    if (!handler) throw new DataError(503, `${provider.id} 未提供 ${kind}`)
    try {
      abort.throwIfAborted()
      const raw = kind === 'sources'
        ? (await Promise.all([...providers].map(source => source.handlers.sources?.({},abort,query) ?? []))).flat()
        : await handler(params,abort,query)
      abort.throwIfAborted()
      const result = shapes[kind].safeParse(raw)
      if (!result.success) throw new DataError(502, `${provider.id} 返回的 ${kind} 数据不符合接口约定`)
      const payload = result.data
      if ('code' in params && (!('code' in payload) || payload.code !== params.code)) {
        throw new DataError(502, '数据来源与证券代码不符')
      }
      if ('date' in params && (!('date' in payload) || payload.date !== params.date)) {
        throw new DataError(502, '交易日历与请求日期不符')
      }
      return payload as Result<Kind>
    } catch (error) {
      if (signal?.aborted && signal.reason?.name === 'TimeoutError') throw new DataError(504,`${provider.id} 请求超时`)
      signal?.throwIfAborted()
      if (timeout.aborted) throw new DataError(503, `${provider.id} 请求超时`)
      if (error instanceof DataError) throw error
      throw new DataError(503, `无法连接 ${provider.id}`)
    }
  }

  return { query }
}
