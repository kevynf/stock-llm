import pg from 'pg'
import type { Connection, Storage, WorkspaceStorage } from './index.js'

function connection(client: pg.Pool | pg.PoolClient): Connection {
  return {
    dialect:'postgres', forUpdate:' FOR UPDATE', forShare:' FOR SHARE', skipLocked:' FOR UPDATE SKIP LOCKED',
    afterSeconds:seconds=>`now() + interval '${seconds} seconds'`,
    async query<T extends object>(sql:string, params:unknown[] = []) {
      const {rows,rowCount} = await client.query(sql,params)
      return {rows:rows as T[],rowCount:rowCount ?? 0}
    },
    async lock(key, namespace) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,$2))',[key,namespace])
    },
  }
}

function postgres(connectionString:string, max:number):Storage {
  const pool = new pg.Pool({connectionString,max,connectionTimeoutMillis:5000,
    statement_timeout:25000,idle_in_transaction_session_timeout:15000})
  pool.on('error',()=>console.error('数据库连接中断，等待重新连接'))
  return {
    ...connection(pool),
    async transaction(run) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await run(connection(client))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },
    close:()=>pool.end(),
  }
}

export function openPostgres():WorkspaceStorage {
  const { DATABASE_URL, STOCKLLM_MARKET_DATABASE_URL } = process.env
  if (!DATABASE_URL) throw new Error('请配置 DATABASE_URL')
  const app = postgres(DATABASE_URL,12)
  const market = STOCKLLM_MARKET_DATABASE_URL ? postgres(STOCKLLM_MARKET_DATABASE_URL,4) : undefined
  return {...app,market,async close(){ await Promise.all([app.close(),market?.close()]) }}
}
