import { hashKey } from '@tanstack/react-query'
import { Bell, ChartCandlestick, ChartNoAxesColumn, FileText, Star, TrendingUp } from 'lucide-react'
import type { BoardTile, TileDraft, WidgetKind, WidgetMetric, WidgetSpec } from '@stockllm/contracts'

export const widgets = {
  quote:{label:'收盘行情',icon:TrendingUp},
  candles:{label:'K 线走势',icon:ChartCandlestick},
  financials:{label:'财务指标',icon:ChartNoAxesColumn},
  disclosures:{label:'最新公告',icon:FileText},
  watchlist:{label:'我的自选股',icon:Star},
  activity:{label:'研究动态',icon:Bell},
} satisfies Record<WidgetKind,{label:string;icon:typeof Bell}>

export const metrics: Record<WidgetMetric,string> = {
  operating_cash_flow:'经营现金流',net_profit:'净利润',roe:'净资产收益率',debt_ratio:'资产负债率',
  profit_growth:'利润增速',revenue_growth:'营收增速',
}

export const metricChoices = Object.entries(metrics).map(([value,label]) => ({value:value as WidgetMetric,label}))

export function isPersonal(spec: WidgetSpec) {
  return spec.kind === 'watchlist' || spec.kind === 'activity'
}

export function tileLabel(tile: TileDraft) {
  if (tile.title) return tile.title
  const {kind,codes,metric} = tile.spec
  const label = kind === 'financials' ? metrics[metric ?? 'operating_cash_flow'] : widgets[kind].label
  return codes.length === 1 ? `${codes[0]} · ${label}` : label
}

export const presets: TileDraft[] = [
  {spec:{kind:'watchlist',codes:[],data_mode:'live'},width:3,height:2},
  {spec:{kind:'activity',codes:[],data_mode:'live'},width:3,height:2},
  {spec:{kind:'quote',codes:['600519'],data_mode:'live',days:30},width:2,height:1},
  {spec:{kind:'candles',codes:['600519'],data_mode:'live',days:90},width:4,height:2},
  {spec:{kind:'financials',codes:['600519','000858'],data_mode:'live',metric:'operating_cash_flow'},width:3,height:2},
  {spec:{kind:'disclosures',codes:['600519'],data_mode:'live'},width:3,height:2},
]

export type EditableTile = BoardTile | (TileDraft & {id?:undefined;position:null})

export function sameTile(left?:BoardTile, right?:BoardTile) {
  return left === right || hashKey([left]) === hashKey([right])
}

export function drawerMatch(tiles:BoardTile[], draft:TileDraft) {
  const key = hashKey([draft.spec])
  return tiles.find(tile => !tile.position && tile.width === draft.width && tile.height === draft.height &&
    tile.title === draft.title && hashKey([tile.spec]) === key)
}

export function fits(tiles: BoardTile[], tile: Pick<EditableTile,'id'|'width'|'height'>, col: number, row: number) {
  if (col < 0 || row < 0 || col + tile.width > 6 || row + tile.height > 100) return false
  return !tiles.some(other => other.id !== tile.id && other.position &&
    other.position.col < col + tile.width && other.position.col + other.width > col &&
    other.position.row < row + tile.height && other.position.row + other.height > row)
}

export function freePosition(tiles: BoardTile[], tile: EditableTile) {
  for (let row = 0; row <= 100 - tile.height; row++) {
    for (let col = 0; col <= 6 - tile.width; col++) {
      if (fits(tiles,tile,col,row)) return {col,row}
    }
  }
}
