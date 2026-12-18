import { z } from 'zod'
import { DataError, type DataProvider, type Result } from '../contracts.js'
import type { SdkQuery } from '../common.js'

interface Connection {
  baseUrl: string
  token?: string
}

function http({ baseUrl, token }: Connection) {
  const base = URL.parse(baseUrl)
  if (!base || !['https:', 'http:'].includes(base.protocol) || base.search || base.hash || base.username || base.password) {
    throw new DataError(503, '金融数据源地址无效')
  }
  base.pathname = base.pathname.replace(/\/+$/, '') + '/'
  return (path: string, params: Record<string, string>, signal: AbortSignal) => {
    const url = new URL(path, base)
    url.search = new URLSearchParams(params).toString()
    return fetch(url, { signal, redirect: 'error', headers: token ? { Authorization: `Bearer ${token}` } : {} })
  }
}

export function akToolsQuery(connection:Connection):SdkQuery {
  const get = http(connection)
  return async (command,params,signal) => {
    if (command !== 'spot' && command !== 'notices') throw new DataError(422,'AKTools 不支持该数据请求')
    const name = command === 'spot' ? 'stock_zh_a_spot_sina' : 'stock_zh_a_disclosure_report_cninfo'
    const response = await get(`api/public/${name}`,params,signal)
    if (!response.ok) {
      await response.body?.cancel()
      throw new DataError(502,`AKTools ${name} 请求失败（HTTP ${response.status}）`)
    }
    return z.array(z.record(z.string(),z.unknown())).max(20000).parse(await response.json())
  }
}

const symbols = z.array(z.object({
  code: z.union([z.string().regex(/^\d{1,6}$/), z.number().int().min(0).max(999999)]).transform(value => String(value).padStart(6, '0')),
  name: z.string().trim().min(1),
})).min(1).max(20000)

function searchDirectory(rows: z.output<typeof symbols>, text: string) {
  const needle = text.trim().toLowerCase()
  return rows.filter(row => /^[036]/.test(row.code) &&
    (row.code.includes(needle) || row.name.toLowerCase().includes(needle))).slice(0, 20)
}

const directoryPage = z.object({
  name:z.literal('stock_info_a_code_name'),
  total_rows:z.number().int().min(1).max(20000),
  returned_rows:z.number().int().min(1).max(1000),
  offset:z.number().int().nonnegative(),
  truncated:z.boolean(),
  rows:symbols,
})

let recentDirectory: {server:string; expires:number; rows:z.output<typeof symbols>} | undefined

export async function searchAkToolsMcp(call: (params: Record<string,unknown>) => Promise<unknown>, text: string, server?: string) {
  if (server && recentDirectory?.server === server && recentDirectory.expires > Date.now()) {
    return searchDirectory(recentDirectory.rows,text)
  }
  const rows: z.output<typeof symbols> = []
  let total = 0
  do {
    const page = directoryPage.safeParse(await call({
      name:'stock_info_a_code_name', params:{}, max_rows:1000, offset:rows.length,
    }))
    if (!page.success) throw new DataError(502,'AKTools MCP 证券目录格式无效')
    const data = page.data
    total ||= data.total_rows
    if (data.total_rows !== total || data.offset !== rows.length || data.returned_rows !== data.rows.length ||
      data.truncated !== (data.returned_rows < total) || data.returned_rows !== Math.min(1000,total - rows.length)) {
      throw new DataError(502,'AKTools MCP 证券目录分页不完整，请稍后重试')
    }
    rows.push(...data.rows)
  } while (rows.length < total)
  if (new Set(rows.map(row => row.code)).size !== total) throw new DataError(502,'AKTools MCP 证券目录存在重复代码')
  if (server) recentDirectory = {server,expires:Date.now() + 15 * 60_000,rows}
  return searchDirectory(rows,text)
}

export function akToolsProvider(connection: Connection): DataProvider {
  const get = http(connection)
  let cache: { expires: number, rows: z.output<typeof symbols> } | undefined

  async function directory(signal: AbortSignal) {
    if (cache && cache.expires > Date.now()) return cache.rows
    const response = await get('api/public/stock_info_a_code_name', {}, signal)
    if (!response.ok) {
      await response.body?.cancel()
      throw new DataError(502, `AKTools 证券目录返回 HTTP ${response.status}`)
    }
    const data = symbols.safeParse(await response.json().catch(() => null))
    if (!data.success) throw new DataError(502, 'AKTools 证券目录缺少有效代码或名称')
    cache = { rows: data.data, expires: Date.now() + 15 * 60_000 }
    return data.data
  }

  return {
    id: 'AKTools',
    handlers: {
      async search({ q: text, data_mode }, signal) {
        if (data_mode !== 'live') throw new DataError(422, 'AKTools 只支持真实数据')
        return searchDirectory(await directory(signal),text)
      },
      async sources(_params, signal): Promise<Result<'sources'>> {
        const item = { id: 'aktools-symbols', provider: 'AKTools', name: '沪深证券搜索' }
        try {
          const rows = await directory(signal)
          return [{ ...item, status: 'available', message: `证券目录共 ${rows.length} 条，按代码或名称查询` }]
        } catch {
          signal.throwIfAborted()
          return [{ ...item, status: 'unavailable', message: '无法读取 AKTools 证券目录' }]
        }
      },
    },
  }
}
