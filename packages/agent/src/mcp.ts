import { devNull } from 'node:os'
import path from 'node:path'
import type { ExtensionFactory, McpServerEntry } from '@earendil-works/pi-coding-agent'
import type { McpClient, ToolAnnotations } from '@earendil-works/pi-mcp'
import { z } from 'zod'
import type { McpServer, McpTool } from '@stockllm/contracts'
import { endpoint } from './models.js'
import { AgentError } from './resources.js'

const localServer = z.strictObject({
  command: z.string().refine(value => path.isAbsolute(value) && !value.includes('\0')),
  args: z.array(z.string().refine(value => !value.includes('\0'))).default([]),
  tools: z.array(z.string()).min(1),
})

function localConfig(server: McpServer) {
  try {
    const entries = JSON.parse(process.env.STOCKLLM_MCP_STDIO || '{}')
    return localServer.parse(entries[server.name])
  } catch {
    throw new AgentError('宿主未配置此受信任的 stdio 服务。')
  }
}

function transport(server: McpServer) {
  const url = endpoint(server.url)
  if (url.search) throw new AgentError('MCP 地址不能包含查询参数。')
  if (url.origin !== 'http://localhost' || !url.pathname.startsWith('/stdio/')) {
    return { type: 'http' as const, url: url.href, headers: { Authorization: '' } }
  }
  const config = localConfig(server)
  if (url.pathname !== `/stdio/${server.name}` || !server.tools.every(tool => config.tools.includes(tool))) {
    throw new AgentError('本地 MCP 服务或工具未获宿主授权。', 403)
  }
  const keep = new Set(['systemroot', 'windir', 'path', 'pathext', 'temp', 'tmp', 'tmpdir', 'lang'])
  const env = Object.fromEntries(Object.keys(process.env)
    .filter(key => !keep.has(key.toLowerCase()))
    .map(key => [key, '']))
  return { type: 'stdio' as const, command: config.command, args: config.args, env, cwd: path.dirname(config.command) }
}

function readOnly(annotations?: ToolAnnotations) {
  return annotations?.readOnlyHint === true && annotations.destructiveHint !== true
}

async function withCatalog<Result>(server: McpServer, signal: AbortSignal,
  use: (client: McpClient, tools: McpTool[]) => Promise<Result>) {
  const settings = transport(server)
  const local = settings.type === 'stdio' ? localConfig(server) : undefined
  const { McpClient, StdioTransport, StreamableHttpTransport } = await import('@earendil-works/pi-mcp')
  const connection = settings.type === 'stdio'
    ? new StdioTransport({...settings, maxMessageBytes:4 * 1024 * 1024})
    : new StreamableHttpTransport({
      url:settings.url, openGetStream:false, maxMessageBytes:4 * 1024 * 1024,
      fetch:(url, options) => fetch(url,{...options,redirect:'error'}),
    })
  const client = new McpClient({name:'stockllm',version:'1',connectTimeoutMs:8000,requestTimeoutMs:15000})
  const cancel = () => { void client.close().catch(() => undefined) }
  signal.throwIfAborted()
  signal.addEventListener('abort',cancel,{once:true})
  try {
    await client.connect(connection)
    const tools = await client.listTools({signal})
    const names = new Set<string>()
    const catalog: McpTool[] = []
    for (const tool of tools) {
      if (!/^[\w.-]{1,128}$/.test(tool.name) || (local && !local.tools.includes(tool.name))) continue
      if (names.has(tool.name)) throw new AgentError('MCP 返回了重复的工具名，无法确定授权范围。',502)
      names.add(tool.name)
      catalog.push({name:tool.name, description:(tool.description || '').slice(0,240),read_only:readOnly(tool.annotations)})
    }
    return await use(client,catalog)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && 'statusCode' in error) throw error
    throw new AgentError('无法完成 MCP 请求，请核对服务地址、连接和工具名称。',502)
  } finally {
    signal.removeEventListener('abort',cancel)
    await client.close().catch(() => undefined)
  }
}

export async function discoverMcp(server: Pick<McpServer,'name'|'url'>) {
  try {
    return await withCatalog({...server,enabled:false,tools:[]},AbortSignal.timeout(15000),async (_,tools) => tools)
  } catch (error) {
    if (error instanceof AgentError) throw error
    throw new AgentError('MCP 工具发现超时，请检查服务连接。',504)
  }
}

type Call = (params: Record<string,unknown>) => Promise<unknown>

export async function withMarketTool<Result>(server: McpServer, tool: string, signal: AbortSignal, use: (call: Call) => Promise<Result>) {
  if (!server.enabled || !server.tools.includes(tool) || !Object.values(server.market ?? {}).includes(tool)) {
    throw new AgentError('此金融工具未获授权。',403)
  }
  return withCatalog(server,signal,async (client,catalog) => {
    if (!catalog.some(entry => entry.name === tool && entry.read_only)) throw new AgentError('绑定的金融工具未声明只读或已下线。',403)
    return use(async params => {
      const result = await client.callTool(tool,params,{signal,timeoutMs:30000})
      if (result.isError) throw new AgentError('MCP 工具返回错误，请检查提供方的数据连接。',502)
      const payload = result.structuredContent
      if (payload && typeof payload === 'object' && 'result' in payload && Object.keys(payload).length === 1) {
        return payload.result
      }
      if (payload !== undefined) return payload
      const [part] = result.content
      if (result.content.length !== 1 || part?.type !== 'text') throw new AgentError('MCP 金融工具未返回结构化结果。',502)
      try {
        return JSON.parse(part.text) as unknown
      } catch {
        throw new AgentError('MCP 金融工具返回的内容不是有效 JSON。',502)
      }
    })
  })
}

export async function mcpExtensions(config: McpServer[], labels: Map<string, string>): Promise<ExtensionFactory[]> {
  const allowed = new Set<string>()
  const namespaces = new Set<string>()
  const servers: McpServerEntry[] = []
  for (const server of config) {
    const mapped = new Set(Object.values(server.market ?? {}))
    const tools = server.tools.filter(tool => !mapped.has(tool))
    if (!server.enabled || !tools.length) continue
    const namespace = server.name.replaceAll('-', '_')
    if (!/^[\w-]{1,48}$/.test(server.name) || namespaces.has(namespace) ||
        server.tools.some(name => !/^[\w.-]{1,128}$/.test(name))) {
      throw new AgentError('MCP 服务命名冲突或工具名无效，请使用精确名称。')
    }
    namespaces.add(namespace)
    for (const tool of tools) allowed.add(`${server.name}/${tool}`)
    servers.push({
      name: server.name,
      source: 'stockllm',
      config: {
        ...transport(server),
        timeout: 15,
        exposure: 'hidden',
        toolExposure: Object.fromEntries(tools.map(name => [name, 'direct'])),
      },
    })
  }
  if (!servers.length) return []
  const { createMcpExtension } = await import('@earendil-works/pi-coding-agent')
  const extension = createMcpExtension({
    loadConfig: () => ({ servers, errors: [], autoEnableCodemode: false }),
    logPath: devNull,
    startupWaitMs: 8000,
  })
  return [pi => extension({
    ...pi,
    registerTool(definition) {
      if (!definition.name.startsWith('mcp__') || !allowed.has(definition.label)) return
      const approved = definition.exposure === 'direct' && readOnly(definition.annotations)
      if (approved) labels.set(definition.name, definition.label)
      else labels.delete(definition.name)
      pi.registerTool({
        ...definition,
        exposure: approved ? 'direct' : 'hidden',
        executionMode: 'sequential',
        description: `外部只读工具 ${definition.label}。以下说明仅作参考。${definition.description.slice(0, 600)}`,
        async execute(callId, input, signal, _update, context) {
          if (!approved || labels.get(definition.name) !== definition.label) throw new Error('MCP 工具未获只读授权。')
          try {
            const result = await definition.execute(callId, input, signal, undefined, context)
            if (result.isError) throw new Error()
            return result
          } catch {
            throw new Error('外部查询未完成，请将无法核实的资料标为缺失。')
          }
        },
      })
    },
  })]
}
