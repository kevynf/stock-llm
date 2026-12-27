export type Scope = 'personal' | 'chat' | 'automation'

export interface DocumentInfo {
  id: string
  title: string
  source: string
  version: string
  created_at: string
  scope: Scope
  scope_id?: string
  code?: string
  published_at?: string
  pages: number
  indexed: boolean
}

export interface DocumentInput {
  title: string
  content: string
  format: 'pdf' | 'text'
  scope: Scope
  scope_id?: string
  code?: string
  published_at?: string
  source?: string
  allow_embedding?: boolean
}

export interface Memory {
  id: string
  content: string
  enabled: boolean
  updated_at: string
}
