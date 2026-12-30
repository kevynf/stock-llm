import type { CalculationTable } from '@stockllm/contracts'

export const calculationSource = 'QuickJS · 本轮数据与指定文件'

function record(value:unknown): value is Record<string,unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function calculationTable(result:unknown,ordering?:CalculationTable['sort']):CalculationTable | undefined {
  const envelope = record(result) && Array.isArray(result.rows) ? result : undefined
  let rows = envelope?.rows ?? result
  if (record(rows)) {
    const entries = Object.entries(rows)
    if (entries.length < 2) return
    if (entries.every(([,item])=>record(item))) {
      let key = '项目'
      while (entries.some(([,item])=>Object.hasOwn(item as object,key))) key += '名'
      rows = entries.map(([label,item])=>({[key]:label,...item as object}))
    } else if (entries.every(([,item])=>typeof item === 'number' || item === null)) {
      rows = entries.map(([项目,数值])=>({项目,数值}))
    }
  }
  if (!Array.isArray(rows) || !rows.length || !rows.every(record) || !rows.some(row=>Object.keys(row).length)) return
  const records:Record<string,unknown>[] = rows
  const percentages = new Set<string>()
  const other = new Set<string>()
  for (const row of records) for (const [key,item] of Object.entries(row)) {
    if (item == null) continue
    if (typeof item === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)[%％]$/.test(item) && Number.isFinite(Number(item.slice(0,-1)))) percentages.add(key)
    else other.add(key)
  }
  for (const key of other) percentages.delete(key)
  const table:CalculationTable = {rows:records,percentages:percentages.size ? [...percentages] : undefined}
  const sort = ordering ?? envelope?.sort
  if (!record(sort)) return table
  const {by,direction} = sort
  if (typeof by !== 'string' || (direction !== 'asc' && direction !== 'desc')) return table
  const value = (row:Record<string,unknown>)=>{
    const item = Object.hasOwn(row,by) ? row[by] : undefined
    return percentages.has(by) && typeof item === 'string' ? Number(item.slice(0,-1)) : item
  }
  const values = records.map(value).filter(item=>item != null)
  if (!values.length || !values.every(item=>typeof item === 'number' && Number.isFinite(item))) return table
  const ordered = [...records].sort((a,b)=>{
    const x = value(a) as number | null | undefined
    const y = value(b) as number | null | undefined
    if (x == null) return y == null ? 0 : 1
    if (y == null) return -1
    return direction === 'asc' ? x-y : y-x
  })
  return {...table,rows:ordered,sort:{by,direction}}
}
