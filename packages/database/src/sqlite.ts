import { Database, type SQLQueryBindings } from 'bun:sqlite'
import { join } from 'node:path'
import type { Connection, Storage, WorkspaceStorage } from './index.js'
import { applicationSchema, marketSchema } from './sqlite-schema.js'

function binding(value: unknown): SQLQueryBindings {
  if (value == null) return null
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'string' || typeof value === 'number' || value instanceof Uint8Array) return value
  return JSON.stringify(value)
}

function sqlite(path:string, schema:string):Storage {
  const db = new Database(path,{create:true,strict:true})
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON')
    db.transaction(() => {
      const version = db.query('PRAGMA user_version').get() as {user_version:number}
      if (!version.user_version) db.exec(schema + 'PRAGMA user_version=1;')
      else if (version.user_version !== 1) throw new Error('不支持当前工作区的数据库版本')
      else if (schema === applicationSchema && !db.query("SELECT 1 FROM pragma_table_info('threads') WHERE name='deleted_at'").get()) {
        db.exec('ALTER TABLE threads ADD COLUMN deleted_at TEXT')
      }
    }).immediate()
  } catch (error) {
    db.close()
    throw error
  }

  const tx:Connection = {
    dialect:'sqlite', forUpdate:'', forShare:'', skipLocked:'',
    afterSeconds:seconds=>`strftime('%Y-%m-%dT%H:%M:%fZ','now','+${seconds} seconds')`,
    async lock() {},
    async query<T extends object>(sql:string, params:unknown[] = []) {
      const statement = db.query(sql.replace(/\bapp\./g,'').replace(/\$(\d+)/g,'?$1')
        .replace(/\bnow\(\)/gi,"strftime('%Y-%m-%dT%H:%M:%fZ','now')"))
      const args = params.map(binding)
      if (!statement.columnNames.length) {
        const result = statement.run(...args)
        return {rows:[] as T[],rowCount:Number(result.changes)}
      }
      const rows = statement.all(...args) as T[]
      return {rows,rowCount:rows.length}
    },
  }
  let queue = Promise.resolve()
  function serial<T>(work:()=>Promise<T>) {
    const result = queue.then(work)
    queue = result.then(()=>{},()=>{})
    return result
  }
  return {
    ...tx,
    query:<T extends object>(sql:string,params?:unknown[])=>serial(()=>tx.query<T>(sql,params)),
    transaction:run=>serial(async()=>{
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = await run(tx)
        db.exec('COMMIT')
        return result
      } catch (error) {
        if (db.inTransaction) db.exec('ROLLBACK')
        throw error
      }
    }),
    async close(){await queue;db.close()},
  }
}

export async function openSqlite(home:string):Promise<WorkspaceStorage> {
  const app = sqlite(join(home,'stockllm.db'),applicationSchema)
  try {
    const market = sqlite(join(home,'market.db'),marketSchema)
    return {...app,market,async close(){await Promise.all([app.close(),market.close()])}}
  } catch (error) {
    await app.close()
    throw error
  }
}
