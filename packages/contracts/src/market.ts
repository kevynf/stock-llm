export type Mode = 'live'
export type Strategy = 'quality' | 'trend' | 'stability'

export interface Evidence {
  id: string
  title: string
  source: string
  text: string
  code?: string
  url?: string
  document_id?: string
  page?: number
  period?: string
  published_at?: string
  updated_at?: string
  as_of?: string
  fetched_at?: string
  version?: string
}

export interface DataRow {
  code: string
  name: string
  period: string
  as_of?: string
  values: Record<string, number | null>
  evidence_ids: string[]
}

export interface DataColumn {
  key: string
  label: string
  unit: string
}

export interface Bar {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface WatchItem {
  code: string
  name: string
  note: string
}
