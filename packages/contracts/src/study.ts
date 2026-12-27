import type { Mode, Strategy } from './market.js'
import type { McpServer } from './settings.js'

export type RunStatus = 'queued' | 'running' | 'waiting' | 'complete' | 'failed' | 'cancelled'
export type RunIssue = 'partial' | 'no_disclosures'
export type Trigger = 'manual' | 'daily' | 'trading_day' | 'weekly' | 'disclosure'

export interface Study {
  prompt: string
  codes: string[]
  data_mode: Mode
  as_of?: string
  skill?: string
  use_memory?: boolean
  use_knowledge?: boolean
  document_ids?: string[]
  use_mcp?: boolean
  mcp_scope?: McpServer[]
  strategy?: Strategy
  watchlist?: boolean
  max_steps?: number
  max_output_tokens?: number
  source_run_id?: string
  source_evidence_ids?: string[]
  source_range?: { from: string; to: string }
}

export interface AutomationSpec extends Study {
  name: string
  trigger: Trigger
  time: string
  weekday?: number
  changes_only: boolean
}

export interface Automation extends AutomationSpec {
  id: string
  chat_id: string
  revision: number
  enabled: boolean
  next_run_at: string | null
  last_run_at: string | null
  last_status: RunStatus | null
  last_issue?: RunIssue | null
}
