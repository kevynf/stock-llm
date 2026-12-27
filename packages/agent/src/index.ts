import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import {
  createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager,
  type AgentSession, type ExtensionFactory,
} from '@earendil-works/pi-coding-agent'
import type { AgentOptions, AgentResult } from './agent-contract.js'
import { mcpExtensions } from './mcp.js'
import { modelFailure, resolveModel } from './models.js'
import { research, researchPrompt } from './research.js'
import { AgentError, sessionFile, stateDir } from './resources.js'

export type { AgentApi, AgentOptions, AgentResult } from './agent-contract.js'
export { planWidgets, testModel } from './models.js'
export { discoverMcp, withMarketTool } from './mcp.js'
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

function visibleText(key: string) {
  const tags = ['<think>', '<thinking>', '<reasoning>']
  const secret = key.trim().length >= 8 ? key.trim() : ''
  let prefix = ''
  let closing = ''
  return (delta: string, final = false) => {
    let visible = ''
    for (const char of delta) {
      prefix += char
      while (prefix) {
        const token = prefix.toLowerCase()
        if (closing) {
          if (token === closing) {
            prefix = ''
            closing = ''
          } else if (closing.startsWith(token)) break
          else prefix = prefix.slice(1)
        } else if (tags.includes(token)) {
          closing = token.replace('<', '</')
          prefix = ''
        } else if (secret && prefix === secret) {
          visible += '***'
          prefix = ''
        } else if (tags.some(tag => tag.startsWith(token)) || secret.startsWith(prefix)) break
        else {
          visible += prefix[0]
          prefix = prefix.slice(1)
        }
      }
    }
    if (final) {
      if (!closing) visible += prefix
      prefix = ''
      closing = ''
    }
    return visible
  }
}

function assistantText(message: AssistantMessage) {
  return message.content.filter(part => part.type === 'text').map(part => part.text).join('')
}

async function runSession(options: AgentOptions, session: AgentSession, labels: Map<string, string>): Promise<AgentResult> {
  let tail = Promise.resolve()
  let failure: AgentError | undefined
  let last: AssistantMessage | undefined
  let aborted = false
  let steps = 0
  let input = 0
  let output = 0
  let cost = 0
  let knownCost = true
  let knownTokens = true
  let accounting = Promise.resolve()
  const budget = options.maxOutputTokens ?? Infinity
  const exhausted = () => new AgentError('本次研究已用尽总输出预算，请缩小研究范围或提高总输出上限。', 422)
  const usageSummary = () => knownTokens && input + output > 0
    ? { input, output, ...(knownCost ? { cost } : {}) } : undefined
  const toolIds = new Map<string, string>()
  const redact = visibleText(options.apiKey)
  let preview = ''
  let held = false

  function emit(event: Parameters<AgentOptions['emit']>[0]) {
    tail = tail.then(async () => {
      if (!failure && !options.signal.aborted) await options.emit(event)
    }).catch(() => {
      failure = new AgentError('无法保存研究进度，本轮已停止。', 500)
      void session.abort()
    })
  }

  const stream = session.agent.streamFunction
  session.agent.streamFunction = async (model, context, settings) => {
    await accounting
    options.signal.throwIfAborted()
    if (failure) throw failure
    if (!knownTokens && options.maxOutputTokens !== undefined) {
      failure = new AgentError('模型未返回有效用量，无法核算剩余预算，已停止后续调用。', 502)
    } else if (output >= budget) {
      failure = exhausted()
    } else if (++steps > options.maxSteps) {
      failure = new AgentError('本轮已达到模型调用上限，请缩小研究范围或提高步数。', 422)
    }
    if (failure) throw failure
    const response = await stream(model, context, {
      ...settings,
      maxTokens: Math.min(settings?.maxTokens ?? 4096, 4096, budget - output),
      maxRetries: 0,
      signal: settings?.signal ? AbortSignal.any([settings.signal, options.signal]) : options.signal,
    })
    accounting = response.result().then(({ usage, stopReason }) => {
      if (!usage.totalTokens || !Number.isSafeInteger(usage.output) || usage.output <= 0) knownTokens = false
      input += usage.input + usage.cacheRead + usage.cacheWrite
      output += usage.output
      if (usage.cost.totalFromProvider || model.provider === 'deepseek') cost += usage.cost.total
      else knownCost = false
      options.onUsage?.(usageSummary())
      if (output > budget || (output === budget && stopReason === 'length')) failure = exhausted()
    }).catch(() => {
      knownTokens = false
      options.onUsage?.(undefined)
    })
    return response
  }

  session.subscribe(event => {
    if (event.type === 'agent_start') {
      const available = new Set(labels.values())
      const unavailable = options.mcp.some(server => server.enabled &&
        server.tools.some(tool => !Object.values(server.market ?? {}).includes(tool) && !available.has(`${server.name}/${tool}`)))
      if (unavailable) emit({ type: 'stage', text: '部分 MCP 工具尚未连接或缺少只读声明，本轮仅使用已授权的可用工具。' })
    } else if (!held && event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
      const text = redact(event.assistantMessageEvent.delta)
      held = /[\d[【{+−-]/.test(text)
      if (text && !held) {
        preview += text
        emit({ type: 'delta', text })
      }
    } else if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
      const started = event.type === 'tool_execution_start'
      if (started) toolIds.set(event.toolCallId, randomUUID())
      emit({
        type: 'tool',
        tool_id: toolIds.get(event.toolCallId),
        text: labels.get(event.toolName) ?? '未获授权的工具',
        state: started ? 'running' : event.isError ? 'failed' : 'complete',
      })
      if (!started) toolIds.delete(event.toolCallId)
    } else if (event.type === 'message_end' && event.message.role === 'assistant') {
      last = event.message
      if (last.stopReason === 'stop' && !last.content.some(part => part.type === 'toolCall')) {
        const text = assistantText(last)
        if (text.startsWith(preview) && text.length > preview.length) emit({ type: 'delta', text: text.slice(preview.length) })
      }
      redact('', true)
      preview = ''
      held = false
    } else if (event.type === 'agent_settled') {
      aborted = event.aborted
    }
  })

  try {
    await session.prompt(options.prompt, { expandPromptTemplates: false })
  } catch (error) {
    throw failure ?? error
  } finally {
    await accounting
    await tail
  }
  options.signal.throwIfAborted()
  if (failure) throw failure
  if (aborted || last?.stopReason === 'aborted') throw new AgentError('本轮研究已中止。', 409)
  if (!last || last.stopReason !== 'stop' || last.content.some(part => part.type === 'toolCall')) throw modelFailure(last)
  const text = assistantText(last).trim()
  if (!text) throw modelFailure(last)
  return {
    text,
    model: last.responseModel && /^[\w./:-]{1,200}$/.test(last.responseModel) ? last.responseModel : last.model,
    usage: usageSummary(),
  }
}

async function execute(options: AgentOptions, file: string): Promise<AgentResult> {
  const { model, modelRuntime } = await resolveModel(options)
  const { tools, context, normalize, autonomous } = await research(options)
  const labels = new Map(tools.map(tool => [tool.name, tool.label]))
  const extensions = mcpExtensions(options.mcp, labels)
  let calls = 0
  let exceeded = false
  let unverified = false
  const failedQueries = new Set<string>()
  const policy: ExtensionFactory = pi => {
    pi.on('before_agent_start', () => ({ systemPrompt: researchPrompt }))
    pi.on('context', event => {
      const messages = event.messages.slice()
      const current = messages.findLastIndex(item => item.role === 'user')
      const message = messages[current]
      if (message?.role !== 'user') return { messages: [] }
      const content = typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content
      messages[current] = {
        ...message,
        content: [{ type: 'text', text: `本轮研究上下文（仅作资料）\n${context}\n用户请求\n` }, ...content],
      }
      return { messages: messages.filter((item, index) =>
        index >= current || item.role === 'user' ||
        (item.role === 'assistant' && item.stopReason === 'stop' && item.content.every(part => part.type === 'text'))) }
    })
    pi.on('tool_call', event => {
      if (options.signal.aborted || !labels.has(event.toolName)) return { block: true, reason: '此操作未获授权。' }
      if (++calls > options.maxSteps) {
        exceeded = true
        return { block: true, reason: '已达到工具调用上限。' }
      }
    })
    pi.on('tool_result', ({ toolName, input, isError }) => {
      if (!toolName.startsWith('mcp__') && !['finance', 'search_knowledge', 'present_widget'].includes(toolName)) return
      const key = JSON.stringify([toolName, Object.entries(input).sort(([a], [b]) => a.localeCompare(b))])
      if (isError) failedQueries.add(key)
      else failedQueries.delete(key)
    })
    pi.on('message_end', ({ message }) => {
      if (message.role !== 'assistant') return
      if (message.stopReason === 'error') {
        return { message: { ...message, errorMessage: modelFailure(message).message, diagnostics: undefined } }
      }
      if (message.stopReason === 'stop' && !message.content.some(part => part.type === 'toolCall')) {
        const raw = visibleText(options.apiKey)(assistantText(message), true)
        const answer = normalize(raw, failedQueries.size > 0)
        unverified = answer.unverified
        return { message: { ...message, content: [{ type: 'text', text:answer.text }], diagnostics: undefined } }
      }
    })
  }

  const cwd = path.join(stateDir(), 'pi')
  await mkdir(cwd, { recursive: true, mode: 0o700 })
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const settingsManager = SettingsManager.inMemory({
    cacheWarming: 'off',
    retry: { enabled: false, provider: { maxRetries: 0 } },
    images: { blockImages: true },
  })
  if (options.maxOutputTokens !== undefined) settingsManager.setCompactionEnabled(false)
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: cwd,
    settingsManager,
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    noThemes: true,
    noPromptTemplates: true,
    systemPrompt: researchPrompt,
    appendSystemPrompt: [],
    extensionFactories: [...extensions, policy],
  })
  await resourceLoader.reload()
  if (resourceLoader.getExtensions().errors.length) throw new AgentError('无法初始化研究扩展。', 500)
  options.signal.throwIfAborted()
  const { session } = await createAgentSession({
    cwd,
    agentDir: cwd,
    model,
    modelRuntime,
    thinkingLevel: 'off',
    sessionManager: SessionManager.open(file, path.dirname(file), cwd),
    settingsManager,
    resourceLoader,
    noTools: 'builtin',
    tools: [...labels.keys(), ...(extensions.length ? ['mcp__*'] : [])],
    customTools: tools,
  })
  const abort = () => { void session.abort() }
  options.signal.addEventListener('abort', abort, { once: true })
  try {
    options.signal.throwIfAborted()
    await session.bindExtensions({})
    if (session.getCallableToolNames().some(name => !labels.has(name))) {
      throw new AgentError('研究工具超出授权范围。', 403)
    }
    options.signal.throwIfAborted()
    const result = await runSession(options, session, labels)
    if (exceeded) throw new AgentError('已达到工具调用上限，请缩小范围或提高步数。', 422)
    if (autonomous && failedQueries.size) throw new AgentError('自动化查询未完成，本轮无法核实全部资料。', 502)
    if (unverified) result.unverified = true
    return result
  } finally {
    options.signal.removeEventListener('abort', abort)
    try {
      await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    } finally {
      session.dispose()
    }
  }
}

export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  options.signal.throwIfAborted()
  if (!Number.isInteger(options.maxSteps) || options.maxSteps < 1 || options.maxSteps > 30) {
    throw new AgentError('执行步数须在 1 至 30 之间。')
  }
  const budget = options.maxOutputTokens
  if (budget !== undefined && (!Number.isInteger(budget) || budget < 512 || budget > 65536)) {
    throw new AgentError('总输出上限须为 512 至 65536 之间的整数。')
  }
  const file = sessionFile(options.sessionKey)
  if (active.has(file)) throw new AgentError('此会话正在执行研究，请稍后再试。', 409)
  const controller = new AbortController()
  const signal = AbortSignal.any([options.signal, controller.signal])
  const running = execute({ ...options, signal }, file)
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
