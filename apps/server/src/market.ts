import { AgentError, withMarketTool } from '@stockllm/agent'
import type { McpServer } from '@stockllm/contracts'
import { akToolsProvider, createStockData, DataError, demoProvider, nativeRoutes, mcpMarketProvider } from '@stockllm/stock-data'
import { marketPool } from '@stockllm/database'
import { installed, readPdf, sdkQuery } from './plugins/python.js'

const directory = process.env.STOCKLLM_SEARCH_AKTOOLS_URL

const defaults = nativeRoutes({
  pool:marketPool,sdk:sdkQuery,pdf:readPdf,installed,
  budgetMB:Number(process.env.STOCKLLM_CACHE_BUDGET_MB),
  poolSize:Number(process.env.STOCKLLM_LIVE_POOL_SIZE),
  akTools:process.env.STOCKLLM_AKTOOLS_URL ? {baseUrl:process.env.STOCKLLM_AKTOOLS_URL,token:process.env.STOCKLLM_AKTOOLS_TOKEN} : undefined,
})
if (directory) defaults.search = akToolsProvider({baseUrl:directory,token:process.env.STOCKLLM_SEARCH_AKTOOLS_TOKEN})
export const market = createStockData(defaults,demoProvider)

export function marketForRun(servers: McpServer[], options: {refreshDirectory?:boolean} = {}) {
  if (!servers.some(server => server.enabled && server.market)) return market
  const routes = {...defaults}
  for (const server of servers) {
    if (!server.enabled || !server.market) continue
    const provider = mcpMarketProvider(server.name,server.market,async (tool,signal,use) => {
      try {
        return await withMarketTool(server,tool,signal,use)
      } catch (error) {
        if (error instanceof DataError) throw error
        if (error instanceof AgentError) throw new DataError(error.statusCode,`MCP · ${server.name} · ${error.message}`)
        throw new DataError(502,`MCP · ${server.name} 查询失败，请检查连接、授权与工具只读声明`)
      }
    },options.refreshDirectory ? undefined : JSON.stringify([server.name,server.url]))
    for (const kind of ['search','financials','bars'] as const) {
      if (server.market[kind]) routes[kind] = provider
    }
  }
  return createStockData(routes,demoProvider)
}
