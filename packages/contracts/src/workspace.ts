export type SeriesWindow = {days?:number; before?:number; after?:number}

export type CalculationTable = {
  rows: Record<string,unknown>[]
  sort?: { by:string; direction:'asc'|'desc' }
  percentages?:string[]
}

export type CalculationOutput = {
  evidence_id:string
  value:unknown
  table?:CalculationTable
  windows?:unknown[]
  omitted_fields?:string[]
  sort_error?:string
}

export type WorkspaceFile = { name:string; bytes:number; modified:string; versions:string[] }
export type WorkspaceAction = {
  action:'ls'|'find'|'grep'|'read'|'write'|'edit'|'calculate'|'inspect'
  version?:string
  name?:string
  text?:string
  before?:string
  files?:string[]
  window?:SeriesWindow
  sort?:CalculationTable['sort']
  inputs?:{dataset:number;references:string[]}[]
  offset?:number
}
