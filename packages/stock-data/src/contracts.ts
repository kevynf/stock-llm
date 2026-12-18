import { z } from 'zod'
import type { Mode, Strategy } from '@stockllm/contracts'

type SecurityQuery = { code: string, as_of: string, data_mode: Mode }
export type Queries = {
  search: { q: string, data_mode: Mode }
  financials: SecurityQuery
  disclosures: SecurityQuery
  'disclosure-page': SecurityQuery & { version: string, page: string }
  bars: SecurityQuery & { start: string }
  calendar: { date: string, data_mode: Mode }
  selection: { as_of: string, strategy: Strategy, data_mode: Mode, codes?:string[] }
  sources: Record<string, never>
  health: Record<string, never>
}

const symbol = z.string().regex(/^\d{6}$/)
const metadata = z.object({ source: z.string(), as_of: z.iso.date(), fetched_at: z.string() })
const pricePoint = z.object({
  date: z.iso.date(), open: z.number(), high: z.number(), low: z.number(), close: z.number(), volume: z.number(),
  amount:z.number().nullable().optional(),pctChg:z.number().nullable().optional(),peTTM:z.number().nullable().optional(),
  tradestatus:z.string().optional(),isST:z.string().optional(),
})
const disclosure = z.object({
  version: z.string(), title: z.string(), source: z.string(), published_at: z.iso.date(), url: z.url(),
})
export const shapes = {
  search: z.array(z.object({ code: symbol, name: z.string(), sector: z.string().default('') })),
  financials: z.object({
    code: symbol, name: z.string(), periods: z.array(z.object({
      period: z.iso.date(), published_at: z.iso.date(), updated_at: z.iso.date().optional(),
      source: z.string(), version: z.string(), values: z.record(z.string(), z.number().nullable()),
      units: z.record(z.string(), z.string()),
    })),
  }),
  disclosures: z.object({ code: symbol, items: z.array(disclosure) }),
  'disclosure-page': disclosure.extend({
    code: symbol, page: z.number().int().positive(), pages: z.number().int().positive(),
    text: z.string().max(10000), fetched_at: z.string(),
  }),
  bars: z.object({ code: symbol, bars: z.array(pricePoint), source: metadata, missing_dates: z.array(z.iso.date()).default([]) }),
  calendar: z.object({ date: z.iso.date(), trading: z.boolean() }),
  selection: z.object({
    provider: metadata, excluded: z.array(z.unknown()),
    incomplete:z.boolean().optional(),
    candidates: z.array(z.object({
      code: symbol, name: z.string(), price: z.number(), change_pct: z.number(), passed: z.number(), concerns: z.number(),
      checks: z.array(z.object({ label: z.string(), reason: z.string(), state: z.string() })),
      evidence: z.array(z.object({ title: z.string(), value: z.string(), as_of: z.iso.date(), source: z.string() })),
    })),
  }),
  sources: z.array(z.object({ id: z.string(), provider: z.string(), name: z.string(), status: z.string(), message: z.string() })),
  health: z.object({ status: z.literal('available') }),
} satisfies Record<keyof Queries, z.ZodType>

export type Capability = keyof Queries
export type Result<Kind extends Capability> = z.output<(typeof shapes)[Kind]>
export type StockQuery = <Kind extends Capability>(kind:Kind,params:Queries[Kind],signal?:AbortSignal) => Promise<Result<Kind>>
export type Handlers = {
  [Kind in Capability]?: (params: Queries[Kind], signal: AbortSignal, query:StockQuery) => Promise<unknown>
}

export interface DataProvider {
  id: string
  handlers: Handlers
}

export type DataRoutes = Record<Capability,DataProvider>

export class DataError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
  }
}
