import { z } from 'zod'
import { DataError, shapes, type DataProvider } from '../contracts.js'
import { searchAkToolsMcp } from './aktools.js'

type MarketCapability = 'search' | 'financials' | 'bars'
type Invoke = (args: Record<string,unknown>) => Promise<unknown>
type Connect = (tool: string, signal: AbortSignal, use: (call: Invoke) => Promise<unknown>) => Promise<unknown>

const response = z.object({data_mode:z.literal('live'),truncated:z.literal(false),data:z.unknown()})

export function mcpMarketProvider(name: string, bindings: Partial<Record<MarketCapability,string>>, connect: Connect, directoryKey?: string): DataProvider {
  const id = `MCP · ${name}`
  const handlers: DataProvider['handlers'] = {}
  const query = async (tool: string, params: Record<string,string>, signal: AbortSignal) => connect(tool,signal,async call => {
    const envelope = response.safeParse(await call(params))
    if (!envelope.success) throw new DataError(502,`${id} 未确认真实数据模式及完整性`)
    return envelope.data.data
  })
  const {search,financials,bars} = bindings
  if (search) handlers.search = (params,signal) => search === 'get_data'
    ? connect(search,signal,call => searchAkToolsMcp(call,params.q,directoryKey))
    : query(search,params,signal)
  if (financials) handlers.financials = async (params,signal) => {
    const parsed = shapes.financials.safeParse(await query(financials,params,signal))
    if (!parsed.success || parsed.data.periods.some(item => !item.source.trim() || !item.version.trim() ||
      item.period > params.as_of || item.published_at > params.as_of || (item.updated_at && item.updated_at > params.as_of))) {
      throw new DataError(502,`${id} 财报来源、版本或日期无效`)
    }
    for (const period of parsed.data.periods) period.source = `${period.source} · ${id}`
    return parsed.data
  }
  if (bars) handlers.bars = async (params,signal) => {
    const raw = await query(bars,params,signal)
    const parsed = shapes.bars.extend({adjustment:z.literal('none'),missing_dates:z.array(z.iso.date())}).safeParse(raw)
    if (!parsed.success) throw new DataError(502,`${id} 需要完整的不复权日线数据`)
    const data = parsed.data
    const dates = new Set(data.bars.map(point => point.date))
    if (!data.source.source.trim() || data.source.as_of > params.as_of || dates.size !== data.bars.length ||
      data.missing_dates.some(day => dates.has(day) || day < params.start || day > params.as_of) ||
      data.bars.some(point => point.date < params.start || point.date > data.source.as_of || point.volume < 0 ||
        point.low <= 0 || point.low > Math.min(point.open,point.close) || point.high < Math.max(point.open,point.close))) {
      throw new DataError(502,`${id} 日线范围、价格或交易日期无效`)
    }
    data.source.source = `${data.source.source} · ${id}`
    return data
  }
  return { id,handlers }
}
