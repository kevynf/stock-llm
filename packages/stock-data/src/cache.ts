import type { Pool } from 'pg'
import { DataError } from './contracts.js'

export type Entry<Payload> = {day:string;payload:Payload;version:string;fetched_at:string}
type Write = {namespace:string;day:string;version?:string;payload:unknown}

export class MarketCache {
  private readonly active = new Map<string,Promise<void>>()

  constructor(private readonly pool:Pool | undefined,private readonly budget:number) {}

  async check() {
    if (!this.pool) return
    const {rows} = await this.pool.query(`SELECT bool_and(has_table_privilege('market_cache.entries',permission)) AS allowed
      FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS permissions(permission)`)
    if (!rows[0].allowed) throw new DataError(503,'行情缓存角色权限不足')
  }

  async serial<Result>(key:string,signal:AbortSignal,read:()=>Promise<Result>) {
    const previous = this.active.get(key)
    let release!:()=>void
    const next = new Promise<void>(resolve => { release=resolve })
    this.active.set(key,next)
    try {
      await previous
      signal.throwIfAborted()
      return await read()
    } finally {
      if (this.active.get(key) === next) this.active.delete(key)
      release()
    }
  }

  async load<Payload>(namespace:string,code:string,start:string,end:string,seconds?:number):Promise<Entry<Payload>[]> {
    if (!this.pool) return []
    const {rows} = await this.pool.query(`SELECT day::text,version,payload,fetched_at FROM market_cache.entries
      WHERE namespace=$1 AND code=$2 AND day BETWEEN $3 AND $4
      AND ($5::int IS NULL OR fetched_at >= now()-$5 * interval '1 second') ORDER BY day,fetched_at,version`,
    [namespace,code,start,end,seconds ?? null])
    return rows.map(row => ({...row,fetched_at:row.fetched_at.toISOString()}))
  }

  async save(code:string,entries:Write[]) {
    if (!this.pool || !entries.length) return
    const connection = await this.pool.connect()
    try {
      await connection.query('BEGIN')
      await connection.query("SELECT pg_advisory_xact_lock(hashtext('stockllm.market_cache'))")
      await connection.query(`INSERT INTO market_cache.entries(namespace,code,day,version,payload,size_bytes)
        SELECT namespace,$1,day,coalesce(version,''),payload,octet_length(payload::text)
        FROM jsonb_to_recordset($2) AS incoming(namespace text,day date,version text,payload jsonb)
        ON CONFLICT(namespace,code,day,version) DO UPDATE SET payload=excluded.payload,
          size_bytes=excluded.size_bytes,fetched_at=excluded.fetched_at`,[code,JSON.stringify(entries)])
      const {rows} = await connection.query('SELECT coalesce(sum(size_bytes),0) AS size FROM market_cache.entries')
      const excess = Number(rows[0].size)-this.budget
      if (excess > 0) await connection.query(`WITH oldest AS (
        SELECT namespace,code,day,version,sum(size_bytes) OVER (ORDER BY fetched_at,namespace,code,day,version)-size_bytes AS prior
        FROM market_cache.entries)
        DELETE FROM market_cache.entries USING oldest
        WHERE (entries.namespace,entries.code,entries.day,entries.version) =
          (oldest.namespace,oldest.code,oldest.day,oldest.version) AND oldest.prior < $1`,[excess])
      await connection.query('COMMIT')
    } catch (error) {
      await connection.query('ROLLBACK')
      throw error
    } finally {
      connection.release()
    }
  }
}
