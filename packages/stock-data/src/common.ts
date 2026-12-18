import { createHash } from 'node:crypto'
import { DataError } from './contracts.js'

export type RecordRow = Record<string,unknown>
export type SdkOperation = 'spot' | 'notices' | 'calendar' | 'bars' | 'universe'
export type SdkQuery = (operation:SdkOperation, params:Record<string,string>, signal:AbortSignal) => Promise<RecordRow[]>
export type PdfReader = (bytes:Buffer,signal:AbortSignal) => Promise<string[]>

export const units = {
  net_profit:'元', operating_cash_flow:'元', roe:'%', debt_ratio:'%', profit_growth:'%', revenue_growth:'%',
}

export function version(value:unknown) {
  const stable = JSON.stringify(value,(_,item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]])) : item)
  return createHash('sha256').update(stable).digest('hex')
}

export function shanghai(instant = new Date()) {
  return new Date(instant.valueOf()+8*3600000).toISOString().slice(0,19)
}

export function marketDate(value:unknown) {
  if (typeof value !== 'string') return
  const text = value.trim()
  const date = text.slice(0,10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(text)) ||
    new Date(date).toISOString().slice(0,10) !== date) return
  return /(?:Z|[+-]\d\d:?\d\d)$/.test(text) ? shanghai(new Date(text)).slice(0,10) : date
}

export function shift(date:string,offset:number) {
  return new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10)
}

export function days(first:string,last:string) {
  const length = (Date.parse(last)-Date.parse(first))/86400000+1
  if (!Number.isInteger(length) || length < 1 || length > 1827) throw new DataError(422,'日期范围无效或超过五年')
  return Array.from({length},(_,offset) => shift(first,offset))
}

export function gaps(dates:string[],covered:Map<string,unknown>) {
  const ranges:string[][] = []
  let group:string[] | undefined
  for (const date of dates) {
    if (covered.has(date)) group = undefined
    else {
      if (!group) ranges.push(group = [])
      group.push(date)
    }
  }
  return ranges
}

export function amount(value:unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export async function fetchUrl(url:URL,signal:AbortSignal,init:RequestInit={}) {
  const response = await fetch(url,{...init,redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])})
  if (!response.ok && !response.headers.has('location')) {
    await response.body?.cancel()
    throw new DataError(502,`${url.hostname} 查询失败（HTTP ${response.status}）`)
  }
  return response
}
