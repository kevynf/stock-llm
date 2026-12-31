import type { McpServer, Strategy, Study } from '@stockllm/contracts'

export const mcpNames: Record<NonNullable<McpServer['builtin']>,string> = {
  aktools:'AKTools', exa:'Exa', tavily:'Tavily',
}

export const strategies: Record<Strategy, string> = { quality: '经营质量', trend: '趋势动量', stability: '稳健表现' }

export const companyLimit = 20

export function companyLimitIssue(count: number) {
  return count > companyLimit ? `每次最多研究 ${companyLimit} 家公司，请缩小范围。` : ''
}

export function documentLimitIssue(study: Study, attachments = 0) {
  return (study.document_ids?.length ?? 0) + attachments > 20 ? '每次研究最多可使用 20 份资料，含附件。' : ''
}

export function outputBudgetIssue(value?: number) {
  return value !== undefined && (!Number.isInteger(value) || value < 512 || value > 65536)
    ? '总输出上限须为 512 至 65536 之间的整数。' : ''
}

export function outputBudget(study: Study) {
  return study.max_output_tokens === undefined ? '默认' : `${study.max_output_tokens.toLocaleString('zh-CN')} Token`
}

export function mcpSummary(scope: Study['mcp_scope']) {
  return scope?.map(server => {
    const tools = server.tools.map(tool => {
      const binding = Object.entries(server.market ?? {}).find(([,name]) => name === tool)?.[0]
      return binding ? `${tool}（${binding}）` : tool
    })
    return `${server.builtin ? mcpNames[server.builtin] + '（内置）' : server.name + ' · ' + server.url} · ${tools.join('、')}`
  }).join(' / ') || '待核对工具清单'
}
