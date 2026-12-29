import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { McpServer, Preferences, Study } from '@stockllm/contracts'
import { decodeRow, storage, type PreferenceRow, type Tx } from '@stockllm/database'
import { embeddingConfigured } from '@stockllm/knowledge'
import { mcpPresets, validMcpEndpoint } from '@stockllm/agent'
import { problem, shanghaiDate } from './support.js'

export const symbol = z.string().regex(/^\d{6}$/)
export const dateValue = z.iso.date().refine(value => value >= '1990-01-01' && value <= shanghaiDate())
const url = z.url().refine(value => {
  const parsed = new URL(value)
  return !parsed.hash && !parsed.username && !parsed.password && !parsed.search &&
    (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)))
})

const toolName = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/)
const presets = Object.values(mcpPresets)
const maxServers = 12 + presets.length
const presetKeys = Object.keys(mcpPresets) as Array<keyof typeof mcpPresets>
export const mcpEndpoint = z.object({
  name:z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/),url,builtin:z.enum(presetKeys).optional(),
}).refine(validMcpEndpoint)
export const mcpServer = mcpEndpoint.safeExtend({
  enabled:z.boolean(),
  tools:z.array(toolName).max(48),
  market:z.strictObject({search:toolName.optional(),financials:toolName.optional(),bars:toolName.optional()}).optional(),
}).refine(server => {
  const bindings = Object.entries(server.market ?? {})
  const preset = server.builtin && mcpPresets[server.builtin]
  if (preset && (server.tools.some(tool => !preset.tools.includes(tool)) ||
      bindings.some(([kind,tool]) => server.builtin !== 'aktools' || kind !== 'search' || tool !== 'get_data'))) return false
  return (!server.enabled || server.tools.length > 0) &&
    bindings.every(([kind,tool]) => tool && server.tools.includes(tool) && (kind === 'search' || tool !== 'get_data')) &&
    new Set(bindings.map(([,tool]) => tool)).size === bindings.length
})

const config = z.object({
  model: z.string().trim().min(1).max(200).regex(/^\S+$/),
  base_url: url.transform(value => new URL(value).href.replace(/\/+$/, '')),
  api_key: z.string().trim().min(1).max(2048).optional(),
  key_action: z.enum(['memory','file','clear']).optional(),
  mcp: z.array(mcpServer).max(maxServers).refine(servers => {
    const enabled = servers.filter(server => server.enabled)
    const bound = enabled.flatMap(server => Object.keys(server.market ?? {}))
    return servers.filter(server => !server.builtin).length <= 12 &&
      new Set(servers.map(server => server.name)).size === servers.length &&
      new Set(enabled.map(server => server.name.replaceAll('-','_'))).size === enabled.length &&
      new Set(bound).size === bound.length
  }),
  use_memory: z.boolean(),
  use_knowledge: z.boolean(),
})

const settings = {
  prompt: z.string().trim().min(1).max(8000),
  codes: z.array(symbol).max(20).transform(codes => [...new Set(codes)]),
  data_mode: z.literal('live').default('live'),
  skill: z.string().trim().max(100).optional(),
  strategy: z.enum(['trend','stability','quality']).optional(),
  document_ids: z.array(z.uuid()).max(20).optional(),
  watchlist: z.boolean().optional(),
  max_steps: z.number().int().min(1).max(30).optional(),
  max_output_tokens: z.number().int().min(512).max(65536).optional(),
  use_memory: z.boolean().optional(),
  use_knowledge: z.boolean().optional(),
  use_mcp: z.boolean().optional(),
  mcp_scope: z.array(mcpServer).max(maxServers).optional(),
}

export function approvedMcp(input: Pick<Study,'use_mcp'|'mcp_scope'>, current: McpServer[]) {
  if (!input.use_mcp) return []
  if (!input.mcp_scope?.length || !input.mcp_scope.every(grant => grant.enabled &&
    current.some(server => server.enabled && isDeepStrictEqual(server,grant)))) {
    throw problem(409,'MCP 授权已变更，请核对服务和工具后重新确认')
  }
  return input.mcp_scope
}

export async function captureMcp<Input extends Study>(tx: Tx, input: Input): Promise<Input> {
  if (!input.use_mcp) {
    const updated = {...input}
    delete updated.mcp_scope
    return updated
  }
  const row = await readSettings(tx)
  const current = row?.config.mcp.filter(server => server.enabled) ?? []
  const scope = input.mcp_scope ?? current
  return {...input, mcp_scope:approvedMcp({...input,mcp_scope:scope},current)}
}

export const runInput = z.object({
  ...settings,
  chat_id: z.uuid().optional(),
  request_id: z.string().trim().min(1).max(128),
  intent: z.enum(['chat','automation','memory','compare','research','screen']).default('chat'),
  as_of: dateValue.optional(),
  source_run_id: z.uuid().optional(),
  source_evidence_ids: z.array(z.string().regex(/^[\w.:-]{1,128}$/)).min(1).max(100).optional(),
  source_range: z.object({from:dateValue,to:dateValue}).optional(),
}).refine(value => !value.source_evidence_ids || (value.source_run_id && !value.watchlist && value.codes.length > 0))
  .refine(value => !value.source_range || (value.source_evidence_ids && value.codes.length === 1 &&
    value.source_range.from <= value.source_range.to && (!value.as_of || value.source_range.to <= value.as_of)))

export const automationSpec = z.object({
  ...settings,
  name: z.string().trim().min(1).max(120),
  trigger: z.enum(['manual','daily','trading_day','weekly','disclosure']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekday: z.number().int().min(1).max(7).optional(),
  changes_only: z.boolean().default(false),
}).refine(value => value.trigger !== 'disclosure' || value.watchlist || value.codes.length > 0)
  .refine(value => !value.watchlist || value.codes.length === 0)
  .refine(value => value.trigger !== 'weekly' || value.weekday !== undefined)

const defaults = {
  model: process.env.STOCKLLM_MODEL || 'deepseek-flash',
  base_url: process.env.STOCKLLM_MODEL_BASE_URL || 'https://api.deepseek.com',
  mcp: [],
  use_memory: false,
  use_knowledge: false,
}

const temporaryKeys = new Map<string,string>()
const credentials = z.record(z.string(),z.string().min(1).max(2048))

function authPath() {
  return join(process.env.STOCKLLM_AGENT_DIR || process.env.STOCKLLM_STATE_DIR!, 'auth.json')
}

function savedKeys() {
  const file = authPath()
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error()
    return credentials.parse(JSON.parse(readFileSync(file,'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw problem(409,'无法读取 auth.json，请检查文件格式和访问权限。')
  }
}

function environmentKey(address: string) {
  if (address === defaults.base_url.replace(/\/+$/, '') && process.env.STOCKLLM_MODEL_API_KEY) {
    return process.env.STOCKLLM_MODEL_API_KEY
  }
  if (/^https:\/\/api\.deepseek\.com(?:\/v1)?$/.test(address) && process.env.DEEPSEEK_API_KEY) {
    return process.env.DEEPSEEK_API_KEY
  }
  return ''
}

export async function apiKey(address: string) {
  return environmentKey(address) || temporaryKeys.get(address) || savedKeys()[address] || ''
}

function updateKey(address: string, key: string | undefined, action: 'memory' | 'file' | 'clear') {
  if (environmentKey(address)) throw problem(409,'此地址的密钥由环境变量管理，请修改对应环境变量。')
  if (action !== 'clear' && !key) throw problem(422,'请输入模型密钥。')
  const keys = savedKeys()
  if (action === 'file' || keys[address]) {
    const file = authPath()
    const temp = file + '.' + randomUUID() + '.tmp'
    if (action === 'file' && key) keys[address] = key
    else delete keys[address]
    try {
      if (Object.keys(keys).length) {
        mkdirSync(dirname(file),{recursive:true,mode:0o700})
        writeFileSync(temp,JSON.stringify(keys,null,2),{flag:'wx',mode:0o600})
        renameSync(temp,file)
      } else rmSync(file,{force:true})
    } catch {
      rmSync(temp,{force:true})
      throw problem(409,'无法更新 auth.json，请检查目录权限。')
    }
  }
  if (action === 'memory' && key) temporaryKeys.set(address,key)
  else temporaryKeys.delete(address)
}

export async function readSettings(tx?:Tx) {
  const {rows} = await (tx ?? storage).query<PreferenceRow>("SELECT * FROM app.preferences WHERE id='personal'" + (tx?.forShare ?? ''))
  return rows[0] && decodeRow(rows[0])
}

export async function getPreferences(): Promise<Preferences> {
  const row = await readSettings()
  const saved = row?.config ?? config.parse(defaults)
  const mcp = [
    ...presets.map(preset => saved.mcp.find(server => server.builtin === preset.builtin) ?? preset),
    ...saved.mcp.filter(server => !server.builtin),
  ]
  const address = saved.base_url
  const source = environmentKey(address) ? 'environment' : temporaryKeys.has(address) ? 'memory' : savedKeys()[address] ? 'file' : undefined
  return { ...saved, mcp, key_configured: Boolean(source), key_source:source, embedding_configured: embeddingConfigured() }
}

export async function savePreferences(body: unknown) {
  const { api_key, key_action, ...values } = config.parse(body)
  if (api_key || key_action) updateKey(values.base_url,api_key,key_action ?? 'memory')
  await storage.query("INSERT INTO app.preferences(id,config) VALUES ('personal',$1) ON CONFLICT(id) DO UPDATE SET config=excluded.config", [JSON.stringify(values)])
  return getPreferences()
}
