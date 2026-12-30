import { rm } from 'node:fs/promises'
import type { AgentOptions, AgentResult } from './agent-contract.js'
import { AgentError, sessionFile } from './resources.js'

export type { AgentApi, AgentOptions, AgentResult } from './agent-contract.js'
export { planWidgets, testModel } from './models.js'
export { mcpPresets, validMcpEndpoint, configureAktools, discoverMcp, withMarketTool } from './mcp.js'
export { AgentError } from './resources.js'
export { importSkill, listSkills } from './resources.js'

const active = new Map<string, { controller: AbortController; closed: Promise<void> }>()

export async function deleteSession(sessionKey: string): Promise<void> {
  const file = sessionFile(sessionKey)
  const current = active.get(file)
  if (current) {
    current.controller.abort()
    return current.closed
  }
  await rm(file, { force: true })
}

export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  options.signal.throwIfAborted()
  if (!Number.isInteger(options.maxSteps) || options.maxSteps < 1 || options.maxSteps > 30) {
    throw new AgentError('执行步数须在 1 至 30 之间。')
  }
  if (options.maxToolCalls !== undefined && (!Number.isInteger(options.maxToolCalls) || options.maxToolCalls < 1 || options.maxToolCalls > 50)) {
    throw new AgentError('工具调用上限须在 1 至 50 之间。')
  }
  const budget = options.maxOutputTokens
  if (budget !== undefined && (!Number.isInteger(budget) || budget < 512 || budget > 65536)) {
    throw new AgentError('总输出上限须为 512 至 65536 之间的整数。')
  }
  const file = sessionFile(options.sessionKey)
  if (active.has(file)) throw new AgentError('此会话正在执行研究，请稍后再试。', 409)
  const controller = new AbortController()
  const signal = AbortSignal.any([options.signal, controller.signal])
  const running = import('./session.js').then(({execute}) => execute({ ...options, signal }, file))
  const closed = running.then(() => undefined, () => undefined).then(async () => {
    if (controller.signal.aborted) await rm(file, { force: true })
  }).finally(() => active.delete(file))
  active.set(file, { controller, closed })
  try {
    const result = await running
    signal.throwIfAborted()
    return result
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof AgentError) throw error
    throw new AgentError('研究会话执行失败，请检查模型、工具配置和应用数据目录。', 502)
  } finally {
    await closed
  }
}
