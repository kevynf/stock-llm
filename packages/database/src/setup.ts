import { initializeDatabase } from './initialize.js'

function databaseUrl(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`请提供 ${name}`)
  return new URL(value)
}

await initializeDatabase(databaseUrl('STOCKLLM_ADMIN_DATABASE_URL'), databaseUrl('DATABASE_URL'),
  databaseUrl('STOCKLLM_MARKET_DATABASE_URL'))
console.log('PostgreSQL、pgvector 和服务角色已就绪')
