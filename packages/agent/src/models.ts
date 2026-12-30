import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { AgentOptions } from './agent-contract.js'
import { AgentError } from './resources.js'

type ModelOptions = Pick<AgentOptions, 'model' | 'baseUrl' | 'apiKey' | 'signal'>

export function endpoint(value: string) {
  const url = URL.parse(value)
  const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || url.username || url.password || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw new AgentError('服务地址须为 HTTPS 或本机 HTTP，不能包含登录信息或片段。')
  }
  return url
}

export async function resolveModel(options: ModelOptions) {
  options.signal.throwIfAborted()
  const url = endpoint(options.baseUrl.trim() || 'https://api.deepseek.com')
  const apiKey = options.apiKey.trim()
  if (!apiKey || /[\r\n]/.test(apiKey)) throw new AgentError('请先配置有效的模型密钥。')
  if (url.search) throw new AgentError('模型地址不能包含查询参数。')
  const baseUrl = url.href.replace(/\/+$/, '')
  const official = /^https:\/\/api\.deepseek\.com(?:\/v1)?$/.test(baseUrl)
  const requested = options.model.trim() || 'deepseek-flash'
  const id = official && requested === 'deepseek-v4-flash' ? 'deepseek-flash' : requested
  if (id.length > 200 || /[\s\x00-\x1f]/.test(id)) throw new AgentError('模型标识格式无效。')

  const [{ ModelRuntime }, { InMemoryCredentialStore }] = await Promise.all([
    import('@earendil-works/pi-coding-agent'), import('@earendil-works/pi-ai'),
  ])
  options.signal.throwIfAborted()
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
    signal: options.signal,
  })
  const builtin = official && modelRuntime.getModel('deepseek', id)
  if (!builtin) {
    modelRuntime.registerProvider('stockllm', {
      api: 'openai-completions',
      baseUrl,
      models: [{
        id,
        name: id,
        input: ['text'],
        reasoning: false,
        contextWindow: 32768,
        maxTokens: 4096,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        compat: {
          supportsStore: false,
          supportsDeveloperRole: false,
          supportsReasoningEffort: false,
          maxTokensField: 'max_tokens',
        },
      }],
    })
  }
  const model = builtin || modelRuntime.getModel('stockllm', id)
  if (!model) throw new AgentError('Pi 无法加载所选模型。')
  await modelRuntime.setRuntimeApiKey(model.provider, apiKey, { signal: options.signal })
  return { modelRuntime, model }
}

export function modelFailure(message?: AssistantMessage) {
  if (message?.stopReason === 'length') return new AgentError('模型输出达到长度限制，请缩小研究范围。', 422)
  if (/\b(401|403)\b|模型鉴权失败/.test(message?.errorMessage ?? '')) return new AgentError('模型鉴权失败，请检查密钥和模型权限。', 502)
  if (/\b429\b|模型服务限流/.test(message?.errorMessage ?? '')) return new AgentError('模型服务限流，请稍后再试。', 429)
  const reason = message?.errorMessage ?? ''
  if (/\b402\b|余额不足/.test(reason)) return new AgentError('模型服务余额不足，请检查账户额度。', 402)
  if (/\b5\d\d\b|模型服务暂时不可用/.test(reason)) return new AgentError('模型服务暂时不可用，请稍后重试。', 502)
  if (/timeout|timed out|超时/i.test(reason)) return new AgentError('模型请求超时，请稍后重试。', 504)
  if (/connection|socket|fetch failed|ECONN|ENOTFOUND|网络连接中断/i.test(reason)) return new AgentError('模型网络连接中断，请检查网络后重试。', 502)
  return new AgentError('模型未返回有效回答，请检查服务地址、模型名称和网络。', 502)
}

export async function planWidgets(options: ModelOptions, prompt: string): Promise<unknown> {
  const {model,modelRuntime} = await resolveModel(options)
  const message = await modelRuntime.completeSimple(model,{
    systemPrompt:`你为个人投研看板选择磁贴，仅返回 JSON 数组，1 到 6 项。每项形如 {"kind":"candles","codes":["600519"],"days":90,"width":4,"height":2}。
kind 只能为 quote 最新收盘、candles 日线、financials 财务指标、disclosures 公告、watchlist 自选股、activity 研究动态。
后两种 codes 为空，financials 支持 1 到 6 家公司，其余每张一家公司。仅采用用户明确给出的六位证券代码，只有名称时用 names 字符串数组代替 codes，不猜代码。
financials 的 metric 为 net_profit、operating_cash_flow、roe、debt_ratio、profit_growth、revenue_growth 之一。行情 days 为 5 到 365 的整数。
宽度 1 到 6，高度 1 到 4，未指定尺寸则省略。不要生成布局坐标、财务数值、网址、代码或操作指令。需求不明确时返回空数组。`,
    messages:[{role:'user',content:prompt,timestamp:Date.now()}],
  },{signal:options.signal,maxTokens:1024,maxRetries:0,timeoutMs:30000})
  if (message.stopReason !== 'stop') throw modelFailure(message)
  const text = message.content.filter(item => item.type === 'text').map(item => item.text).join('').trim()
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')) as unknown
  } catch {
    throw new AgentError('模型未返回有效的磁贴配置，请补充公司、指标和时间范围。',422)
  }
}

export async function testModel(options: ModelOptions): Promise<string> {
  try {
    const { modelRuntime, model } = await resolveModel(options)
    const message = await modelRuntime.completeSimple(model, {
      messages: [{ role: 'user', content: '只回复 OK', timestamp: Date.now() }],
    }, { signal: options.signal, maxTokens: 32, maxRetries: 0, timeoutMs: 15000 })
    options.signal.throwIfAborted()
    if (message.stopReason !== 'stop' || !message.content.some(part => part.type === 'text' && part.text.trim())) {
      throw modelFailure(message)
    }
    return `模型 ${model.id} 连接成功。`
  } catch (error) {
    options.signal.throwIfAborted()
    throw error instanceof AgentError ? error : modelFailure()
  }
}
