import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from './schema.js'

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 12,
  connectionTimeoutMillis: 5000,
  statement_timeout: 25000,
  idle_in_transaction_session_timeout: 15000,
})
pool.on('error', () => console.error('数据库连接中断，等待重新连接'))
export const database = drizzle(pool, { schema })
export const marketPool = process.env.STOCKLLM_MARKET_DATABASE_URL ? new pg.Pool({
  connectionString:process.env.STOCKLLM_MARKET_DATABASE_URL,
  max:4,connectionTimeoutMillis:5000,statement_timeout:25000,idle_in_transaction_session_timeout:15000,
}) : undefined
marketPool?.on('error',() => console.error('行情缓存连接中断，等待重新连接'))
export type Tx = Parameters<Parameters<typeof database.transaction>[0]>[0]

export * from './schema.js'
