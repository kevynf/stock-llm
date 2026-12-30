import type { CalculationTable, Evidence } from '@stockllm/contracts'

type ObservationWindow = {
  code:string; start?:string; end?:string; days:number; available:number; eligible:number
  before:number; after:number; excluded:{date:string;reason:string}[]
}

type Input = {dataset:number;references?:string[]}

export type CalculationRecord = {
  result:unknown
  script:string
  table?:CalculationTable
  inputs?:Input[]
  files?:Record<string,string>
  calls?:Record<string,number>
  library?:string
  version?:string
  windows?:ObservationWindow[]
  window?:unknown
  windowReads?:string[]
  omitted?:string[]
  snapshot?:string
}

function records(value:unknown):value is CalculationTable['rows'] {
  return Array.isArray(value) && value.length > 0 &&
    value.every(row=>row && typeof row === 'object' && !Array.isArray(row)) &&
    value.some(row=>Object.keys(row).length)
}

export function resultGroups(entry:CalculationRecord) {
  const value = entry.result
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value).flatMap(([name,item])=>{
    if (records(item)) return entry.table && name === 'rows' ? [] : [{name,rows:item}]
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    return Object.entries(item).flatMap(([key,rows])=>records(rows) ? [{name:name+'.'+key,rows}] : [])
  })
}

export function calculationRecord(source:Evidence):CalculationRecord | null | undefined {
  if (source.source !== 'QuickJS · 本轮数据与指定文件') return
  try {
    const entry = JSON.parse(source.text)
    if (typeof entry?.script !== 'string' || !Object.hasOwn(entry,'result')) return null
    const table = entry.table
    if (table && !(records(table.rows) &&
      (!table.percentages || Array.isArray(table.percentages) && table.percentages.every((key:unknown)=>typeof key === 'string')) &&
      (!table.sort || typeof table.sort.by === 'string' && ['asc','desc'].includes(table.sort.direction)))) return null
    if (entry.inputs != null && (!Array.isArray(entry.inputs) || entry.inputs.some((input:Input)=>
      !Number.isSafeInteger(input?.dataset) || input.references && !Array.isArray(input.references)))) return null
    return entry
  } catch { return null }
}

export function evidencePreview(source:Evidence & {calculation?:CalculationRecord | null}) {
  const entry = source.calculation
  if (entry === undefined) return source.text
  if (!entry) return '计算记录无法读取'
  const rows = entry.table?.rows
  const methods = Object.keys(entry.calls ?? {})
  const summary = rows ? rows.length+' 条记录' : resultGroups(entry).map(group=>group.name).join('、')
  return [summary,entry.inputs?.length && entry.inputs.length+' 个数据集',
    methods.join('、'),rows && Object.keys(rows[0]).join('、')].filter(Boolean).join(' · ') || '查看脚本和计算结果'
}
