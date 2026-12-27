import type { TileDraft, WidgetSnapshot } from './board.js'
import type { Bar, DataColumn, DataRow, Evidence } from './market.js'
import type { AutomationSpec, RunIssue, RunStatus, Study, Trigger } from './study.js'

export interface RunInput extends Study {
  widget?: TileDraft
  scheduled_at?: string
  catch_up_from?: string
  chat_id?: string
  request_id: string
  trigger?: Trigger
  intent?: 'chat' | 'automation' | 'memory' | 'compare' | 'screen' | 'research'
}

export type Block =
  | { type:'widget'; tile:TileDraft; snapshot:WidgetSnapshot; evidence_ids?:string[] }
  | { type: 'text'; text: string }
  | { type: 'table'; title: string; columns: DataColumn[]; rows: DataRow[] }
  | { type: 'chart'; title: string; code: string; points: Bar[]; evidence_ids: string[] }
  | { type: 'metric'; label: string; value: number | null; unit: string; evidence_ids: string[] }
  | { type: 'evidence'; evidence: Evidence }
  | { type: 'notice'; text: string; reason?: RunIssue }
  | { type: 'review'; changed: boolean; previous_run_id?: string; added?: number; removed?: number }
  | { type: 'automation'; draft: AutomationSpec; trial_run_id?: string }
  | { type: 'memory'; content: string }

export interface RunEvent {
  sequence: number
  type: 'stage' | 'delta' | 'tool' | 'block' | 'status'
  text?: string
  tool_id?: string
  state?: 'running' | 'complete' | 'failed'
  status?: RunStatus
  block?: Block
}

export interface Run extends Study {
  scheduled_at?: string
  catch_up_from?: string
  id: string
  chat_id: string
  status: RunStatus
  created_at: string
  finished_at?: string
  automation_id?: string
  revision?: number
  trial?: boolean
  issue?: RunIssue
  disclosure_count?: number
  error?: string
  blocks: Block[]
  events: RunEvent[]
  sequence: number
  model?: string
  usage?: { input: number; output: number; cost?: number }
  decision?: 'approved' | 'rejected'
}

export interface Thread {
  id: string
  title: string
  updated_at: string
  automation_id?: string
}
