import type { Bar, Mode } from './market.js'

export type WidgetKind = 'quote' | 'candles' | 'financials' | 'disclosures' | 'watchlist' | 'activity'
export type WidgetMetric = 'net_profit' | 'operating_cash_flow' | 'roe' | 'debt_ratio' | 'profit_growth' | 'revenue_growth'

export interface WidgetSpec {
  kind: WidgetKind
  codes: string[]
  data_mode: Mode
  days?: number
  metric?: WidgetMetric
}

export interface TileDraft {
  spec: WidgetSpec
  width: number
  height: number
  title?: string
}

export interface BoardTile extends TileDraft {
  id: string
  position: {col:number;row:number} | null
}

export interface Board {
  revision: number
  tiles: BoardTile[]
}

export interface WidgetSnapshot {
  source: string
  as_of: string
  fetched_at: string
  warning?: string
  bars?: Bar[]
  rows?: {label:string;detail:string;code?:string;value?:number | null;unit?:string;url?:string;chat_id?:string;run_id?:string}[]
}
