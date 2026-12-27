import type { AutomationSpec, McpServer, RunEvent, Skill, TileDraft, WidgetSpec } from '@stockllm/contracts'

export interface AgentOptions {
  model: string
  baseUrl: string
  apiKey: string
  sessionKey: string
  prompt: string
  context: string
  asOf: string
  codes: string[]
  skill?: string
  mcp: McpServer[]
  maxSteps: number
  maxOutputTokens?: number
  onUsage?: (usage: AgentResult['usage']) => void
  signal: AbortSignal
  presentWidget?: (spec: Omit<WidgetSpec,'data_mode'>,size?:Partial<Pick<TileDraft,'width'|'height'>>) => Promise<unknown>
  emit: (event: Omit<RunEvent, 'sequence'>) => Promise<void>
  finance: (query: { kind: 'financials' | 'compare' | 'bars' | 'disclosures' | 'disclosure-page' | 'research' | 'search' | 'screen'; code?: string; codes?: string[]; query?: string; page?: number }) => Promise<unknown>
  searchKnowledge: (query: string, code?: string) => Promise<unknown>
  proposeAutomation: (draft: AutomationSpec) => Promise<string>
  proposeMemory: (content: string) => Promise<string>
}

export interface AgentResult {
  text: string
  model: string
  unverified?: boolean
  usage?: { input: number; output: number; cost?: number }
}

export interface AgentApi {
  runAgent(options: AgentOptions): Promise<AgentResult>
  testModel(options: Pick<AgentOptions, 'model' | 'baseUrl' | 'apiKey' | 'signal'>): Promise<string>
  listSkills(): Promise<Skill[]>
  importSkill(content: string): Promise<Skill>
  deleteSession(sessionKey: string): Promise<void>
}
