import { sql } from 'drizzle-orm'
import { boolean, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import type { AutomationSpec, Block, BoardTile, Preferences, Run, RunEvent, RunInput, RunStatus } from '@stockllm/contracts'

const app = pgSchema('app')
const created = () => timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow()
const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' })

export const boards = app.table('boards', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull(),
  tiles: jsonb('tiles').$type<BoardTile[]>().notNull().default([]),
})

export const threads = app.table('threads', {
  id: text('id').primaryKey(),
  deleted_at: instant('deleted_at'),
  title: text('title').notNull(),
  updated_at: instant('updated_at').notNull().defaultNow(),
  automation_id: text('automation_id').unique(),
})

export const automations = app.table('automations', {
  id: text('id').primaryKey(),
  chat_id: text('chat_id').notNull().references(() => threads.id),
  revision: integer('revision').notNull(),
  enabled: boolean('enabled').notNull(),
  next_run_at: instant('next_run_at'),
  baseline: text('baseline'),
  cursor: jsonb('cursor').$type<string[]>().notNull().default([]),
  created_at: created(),
})

export const revisions = app.table('automation_revisions', {
  automation_id: text('automation_id').notNull().references(() => automations.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  spec: jsonb('spec').$type<AutomationSpec>().notNull(),
  created_at: created(),
}, table => [primaryKey({ columns: [table.automation_id, table.revision] })])

export const runs = app.table('runs', {
  id: text('id').primaryKey(),
  chat_id: text('chat_id').notNull().references(() => threads.id, { onDelete: 'cascade' }),
  request_id: text('request_id').notNull().unique(),
  input: jsonb('input').$type<RunInput>().notNull(),
  status: text('status').$type<RunStatus>().notNull().default('queued'),
  automation_id: text('automation_id'),
  revision: integer('revision'),
  trial: boolean('trial').notNull().default(false),
  available_at: instant('available_at').notNull().defaultNow(),
  lease: text('lease'),
  expires_at: instant('expires_at'),
  attempt: integer('attempt').notNull().default(0),
  created_at: created(),
  finished_at: instant('finished_at'),
  blocks: jsonb('blocks').$type<Block[]>().notNull().default([]),
  disclosure_snapshot: jsonb('disclosure_snapshot').$type<string[]>(),
  sequence: integer('sequence').notNull().default(0),
  model: text('model'),
  usage: jsonb('usage').$type<Run['usage']>(),
  error: text('error'),
  decision: text('decision').$type<Run['decision']>(),
}, table => [
  index('thread_history').on(table.chat_id, table.created_at, table.id),
  index('automation_history').on(table.automation_id, table.created_at),
  index('pending_runs').on(table.available_at, table.id).where(sql`status = 'queued'`),
  uniqueIndex('thread_running').on(table.chat_id).where(sql`status = 'running'`),
])

export const events = app.table('run_events', {
  run_id: text('run_id').notNull().references(() => runs.id, { onDelete: 'cascade' }),
  sequence: integer('sequence').notNull(),
  payload: jsonb('payload').$type<RunEvent>().notNull(),
  created_at: created(),
}, table => [primaryKey({ columns: [table.run_id, table.sequence] })])

export const preferences = app.table('preferences', {
  id: text('id').primaryKey(),
  config: jsonb('config').$type<Omit<Preferences,'key_configured' | 'key_source' | 'embedding_configured'>>().notNull(),
})

export const watchlist = app.table('watchlist', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  note: text('note').notNull(),
})

export const notifications = app.table('notifications', {
  run_id: text('run_id').primaryKey().references(() => runs.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  created_at: created(),
  read_at: instant('read_at'),
})
