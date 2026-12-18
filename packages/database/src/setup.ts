import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'

function databaseUrl(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`请提供 ${name}`)
  return new URL(value)
}

const admin = databaseUrl('STOCKLLM_ADMIN_DATABASE_URL')
const app = databaseUrl('DATABASE_URL')
const market = databaseUrl('STOCKLLM_MARKET_DATABASE_URL')
const marketScript = resolve(process.env.STOCKLLM_MARKET_SQL || './market_cache.sql')
const pool = new pg.Pool({ connectionString: admin.href, max: 1 })

async function prepareRole(url: URL, schema: 'app' | 'market_cache') {
  const role = decodeURIComponent(url.username)
  if (!/^[a-z][a-z0-9_]{1,51}$/.test(role) || !url.password || url.pathname !== admin.pathname) {
    throw new Error(`请核对 ${schema} 的角色名、数据库名及密码`)
  }
  const quoted = pg.escapeIdentifier(role)
  const found = await pool.query('select 1 from pg_roles where rolname=$1', [role])
  if (!found.rowCount) {
    await pool.query(`CREATE ROLE ${quoted} LOGIN PASSWORD ${pg.escapeLiteral(decodeURIComponent(url.password))}`)
  }
  await pool.query(`GRANT USAGE ON SCHEMA ${schema} TO ${quoted}`)
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${quoted}`)
}

try {
  if (new Set([app, market, admin].map(url => decodeURIComponent(url.username))).size !== 3) {
    throw new Error('初始化账户、业务账户与行情账户必须独立')
  }
  await pool.query('CREATE EXTENSION IF NOT EXISTS vector')
  await pool.query('CREATE SCHEMA IF NOT EXISTS app')
  await migrate(drizzle(pool), { migrationsFolder: './drizzle' })
  await pool.query(await readFile('knowledge.sql', 'utf8'))
  await pool.query(await readFile(marketScript, 'utf8'))
  await prepareRole(app, 'app')
  await prepareRole(market, 'market_cache')
  for (const [url, ownSchema, otherSchema] of [[app.href, 'app', 'market_cache'], [market.href, 'market_cache', 'app']]) {
    const connection = new pg.Client({ connectionString: url })
    await connection.connect()
    try {
      const { rows } = await connection.query(
        `select has_schema_privilege(current_user,$1,'USAGE') and not has_schema_privilege(current_user,$2,'USAGE') as isolated`,
        [ownSchema, otherSchema],
      )
      if (!rows[0].isolated) throw new Error(`请检查 ${ownSchema} 的角色权限`)
    } finally {
      await connection.end()
    }
  }
  console.log('PostgreSQL、pgvector 和服务角色已就绪')
} finally {
  await pool.end()
}
