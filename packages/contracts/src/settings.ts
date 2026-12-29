import type { Mode } from './market.js'

export interface Skill {
  id: string
  name: string
  description: string
}

export interface McpServer {
  builtin?: 'aktools' | 'exa' | 'tavily'
  name: string
  url: string
  enabled: boolean
  tools: string[]
  market?: Partial<Record<'search' | 'financials' | 'bars', string>>
}

export interface McpTool {
  name: string
  description: string
  read_only: boolean
}

export interface Preferences {
  model: string
  base_url: string
  key_configured: boolean
  key_source?: 'environment' | 'memory' | 'file'
  mcp: McpServer[]
  use_memory: boolean
  use_knowledge: boolean
  embedding_configured: boolean
}

export interface RunSummary {
  origin: 'interactive' | 'trial' | 'automation'
  data_mode: Mode
  runs: number
  failed: number
  samples: number
  p50_ms: number | null
  p95_ms: number | null
  measured: number
  unreported: number
  tokens: number | null
}

export interface Diagnostics {
  runs: number
  failed: number
  queued: number
  tokens: number | null
  last_error?: string | null
  summary: RunSummary[]
  data_module: boolean
  database: boolean
}
