import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { and, asc, desc, eq, getTableColumns, gt, inArray, or, sql } from 'drizzle-orm'
import type { Block, Run, RunEvent, RunInput } from '@stockllm/contracts'
import { automations, database, events, notifications, runs, threads, watchlist, type Tx } from '@stockllm/database'
import { problem, required, shanghaiDate } from '../support.js'
import { selectSnapshot } from './selection.js'

export const activeRuns = new Map<string, AbortController>()
export type Job = typeof runs.$inferSelect
type EventBody = Omit<RunEvent, 'sequence'>

export const runIssue = sql<Run['issue'] | null>`case
  when ${runs.blocks} @> '[{"type":"notice","reason":"partial"}]'::jsonb then 'partial'
  when ${runs.blocks} @> '[{"type":"notice","reason":"no_disclosures"}]'::jsonb then 'no_disclosures'
end`

const { disclosure_snapshot, ...runColumns } = getTableColumns(runs)
const snapshotColumns = {
  ...runColumns, disclosure_count:sql<number | null>`jsonb_array_length(${disclosure_snapshot}) - jsonb_array_length(${runs.input}->'codes')`,
}
type Snapshot = Omit<Job,'disclosure_snapshot'> & { disclosure_count:number | null }

export function mergeBlock(blocks: Block[], event: EventBody) {
  if (event.block) blocks.push(event.block)
  if (event.type === 'delta' && event.text) {
    const last = blocks.at(-1)
    if (last?.type === 'text') last.text += event.text
    else blocks.push({ type: 'text', text: event.text })
  }
}

export async function thread(chatId: string) {
  const [value] = await database.select().from(threads).where(eq(threads.id, chatId))
  return required(value, '未找到对话')
}

function needsReplay(job: Snapshot) {
  return job.status === 'running' || (!job.blocks.length && (job.status === 'cancelled' || job.status === 'failed'))
}

async function snapshots(jobs: Snapshot[]): Promise<Run[]> {
  if (!jobs.length) return []
  const replay = jobs.filter(needsReplay).map(job => job.id)
  const records = await database.select().from(events)
    .where(and(inArray(events.run_id, jobs.map(job => job.id)), or(
      inArray(events.run_id, replay), sql`${events.payload}->>'type' in ('stage','tool')`,
    ))).orderBy(asc(events.sequence))
  const grouped = new Map<string, RunEvent[]>()
  for (const row of records) {
    const list = grouped.get(row.run_id) ?? []
    list.push(row.payload)
    grouped.set(row.run_id, list)
  }
  return jobs.map(job => {
    const history = (grouped.get(job.id) ?? []).filter(item => item.sequence <= job.sequence)
    const blocks = [...job.blocks]
    if (needsReplay(job)) {
      const start = history.findLastIndex(item => item.type === 'status' && item.status === 'running')
      for (const event of history.slice(Math.max(start, 0))) {
        if (job.status === 'running' || (event.block && ['evidence','metric','table','chart','widget','notice'].includes(event.block.type))) {
          mergeBlock(blocks, event)
        }
      }
    }
    const notice = blocks.find(block => block.type === 'notice' && block.reason)
    return {
      ...job.input, id: job.id, chat_id: job.chat_id, status: job.status,
      created_at: job.created_at, finished_at: job.finished_at ?? undefined,
      automation_id: job.automation_id ?? undefined, revision: job.revision ?? undefined,
      trial: job.trial, error: job.error ?? undefined, sequence: job.sequence, blocks,
      issue: notice?.type === 'notice' ? notice.reason : undefined,
      disclosure_count: job.disclosure_count ?? undefined,
      events: history.filter(event => event.type === 'stage' || event.type === 'tool'),
      model: job.model ?? undefined, usage: job.usage ?? undefined, decision: job.decision ?? undefined,
    }
  })
}

export async function readRun(id: string) {
  const [job] = await database.select(snapshotColumns).from(runs).where(eq(runs.id,id))
  return (await snapshots([required(job,'未找到本次研究')]))[0]
}

export async function listRuns(filter: {chatId?: string; automationId?: string}) {
  const rows = await database.select(snapshotColumns).from(runs)
    .where(filter.chatId ? eq(runs.chat_id, filter.chatId) : eq(runs.automation_id, filter.automationId!))
    .orderBy(desc(runs.created_at), desc(runs.id)).limit(100)
  return snapshots(filter.chatId ? rows.reverse() : rows)
}

export async function enqueue(tx: Tx, input: RunInput, options: { automationId?: string; revision?: number; trial?: boolean } = {}) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.request_id}, 1))`)
  const [prior] = await tx.select({
    id:runs.id, input:runs.input, automationId:runs.automation_id, revision:runs.revision, trial:runs.trial,
  }).from(runs).where(eq(runs.request_id, input.request_id))
  if (prior) {
    const original = prior.input.watchlist ? { ...prior.input, codes: [] } : prior.input
    const requested = input.watchlist ? { ...input, codes: [] } : input
    if (prior.automationId !== (options.automationId ?? null) || prior.revision !== (options.revision ?? null) ||
      prior.trial !== Boolean(options.trial) || !isDeepStrictEqual(original,requested)) {
      throw problem(409, '请求标识已用于其他研究')
    }
    return prior.id
  }
  const chatId = input.chat_id ?? randomUUID()
  if (!input.chat_id) await tx.insert(threads).values({ id: chatId, title: input.prompt.slice(0, 48) })
  else {
    const [updated] = await tx.update(threads).set({updated_at: sql`now()`}).where(eq(threads.id, chatId)).returning()
    required(updated, '未找到对话')
  }
  if (input.source_run_id) {
    const [source] = await tx.select().from(runs).where(and(eq(runs.id, input.source_run_id), eq(runs.chat_id, chatId)))
    if (!source || source.input.data_mode !== input.data_mode) throw problem(422, '引用须来自当前对话和同一数据来源')
    const allowed = new Set(source.input.codes)
    for (const block of source.blocks) {
      if (block.type === 'table') for (const row of block.rows) allowed.add(row.code)
      if (block.type === 'widget') for (const code of block.tile.spec.codes) allowed.add(code)
      if (block.type === 'evidence' && block.evidence.code) allowed.add(block.evidence.code)
    }
    if (input.codes.some(code => !allowed.has(code))) throw problem(422, '所选公司超出原报告范围')
    if (input.source_evidence_ids) selectSnapshot(source.blocks,input,input.as_of ?? shanghaiDate())
  }
  if (input.watchlist) {
    const members = await tx.select({code: watchlist.code}).from(watchlist).orderBy(watchlist.code).limit(21)
    const valid = members.length > 0 && members.length <= 20
    if (!valid && !input.scheduled_at) throw problem(422, '动态自选股研究需要 1 至 20 家公司')
    input = { ...input, codes: valid ? members.map(item => item.code) : [] }
  }
  const id = randomUUID()
  await tx.insert(runs).values({
    id, chat_id: chatId, request_id: input.request_id, input,
    automation_id: options.automationId, revision: options.revision, trial: options.trial,
  })
  return id
}

export async function appendEvent(tx: Tx, id: string, event: EventBody, lease?: string) {
  const [changed] = await tx.update(runs).set({ sequence: sql`${runs.sequence} + 1` })
    .where(and(eq(runs.id,id), lease ? and(eq(runs.lease,lease),eq(runs.status,'running'),sql`${runs.expires_at}>now()`) : undefined))
    .returning({ sequence: runs.sequence })
  if (!changed) throw problem(409, '研究已停止或被重新领取')
  const payload = { ...event, sequence: changed.sequence }
  await tx.insert(events).values({ run_id: id, sequence: changed.sequence, payload })
}

export async function pendingEvents(id: string, after: number) {
  return database.select({payload: events.payload}).from(events)
    .where(and(eq(events.run_id, id),gt(events.sequence, after))).orderBy(events.sequence).limit(200)
}

export async function claim() {
  return database.transaction(async tx => {
    const result = await tx.execute<{id: string}>(sql`
      SELECT candidate.id FROM app.runs candidate
      JOIN app.threads thread ON thread.id = candidate.chat_id
      WHERE candidate.status = 'queued' AND candidate.available_at <= now()
        AND NOT EXISTS (SELECT 1 FROM app.runs busy WHERE busy.chat_id=candidate.chat_id AND busy.status='running')
      ORDER BY candidate.available_at, candidate.id
      FOR UPDATE OF thread, candidate SKIP LOCKED LIMIT 1`)
    const id = result.rows[0]?.id
    if (!id) return
    const [job] = await tx.update(runs).set({
      lease: randomUUID(), expires_at: sql`now() + interval '90 seconds'`,
      status: 'running', attempt: sql`${runs.attempt} + 1`,
    }).where(eq(runs.id,id)).returning()
    await appendEvent(tx, id, {type:'status', status:'running'})
    return job
  })
}

export async function recover() {
  await database.transaction(async tx => {
    const expired = await tx.select().from(runs)
      .where(and(eq(runs.status, 'running'), sql`${runs.expires_at} <= now()`)).for('update', {skipLocked:true})
    for (const job of expired) {
      const uncertainBudget = job.input.max_output_tokens !== undefined && job.model !== null
      const retry = !uncertainBudget && job.attempt < 3
      const status = retry ? 'queued' : 'failed'
      await tx.update(runs).set({
        status, lease:null, expires_at:null, error: uncertainBudget ? '执行中断，无法确认已消耗的输出预算，已停止自动重试。'
          : retry ? null : '任务多次中断，请重新发起研究',
        finished_at: retry ? null : sql`now()`,
      }).where(eq(runs.id, job.id))
      await appendEvent(tx, job.id, {type:'status', status})
      if (!retry && job.automation_id && !job.trial) {
        await tx.insert(notifications).values({
          run_id:job.id,title:`执行中断 · ${job.input.prompt.slice(0,50)}`,
        }).onConflictDoNothing()
      }
    }
  })
}

export async function cancel(id: string) {
  await database.transaction(async tx => {
    const [changed] = await tx.update(runs).set({
      status:'cancelled', finished_at:sql`now()`, lease:null, expires_at:null,
    }).where(and(eq(runs.id,id),inArray(runs.status,['running','queued','waiting']))).returning({ id:runs.id })
    if (!changed) throw problem(409,'该任务已经结束')
    await appendEvent(tx,id,{type:'status',status:'cancelled'})
  })
  activeRuns.get(id)?.abort()
}

export interface Outcome {
  blocks: Block[]
  status: 'complete' | 'failed' | 'waiting'
  error?: string
  usage?: Run['usage']
  model?: string
  baseline?: string
  disclosureSnapshot?: string[]
  notify?: boolean
}

export async function finish(job: Job, outcome: Outcome) {
  await database.transaction(async tx => {
    const active = job.automation_id && !job.trial
      ? (await tx.select().from(automations).where(and(eq(automations.id, job.automation_id), eq(automations.revision, job.revision!))).for('update'))[0]
      : undefined
    const partial = outcome.blocks.some(block => block.type === 'notice' && block.reason === 'partial')
    const complete = outcome.status === 'complete' && !partial
    const [updated] = await tx.update(runs).set({
      blocks: outcome.blocks, status: outcome.status, error: outcome.error, usage: outcome.usage, model: outcome.model,
      disclosure_snapshot: complete && job.trial && !job.automation_id ? outcome.disclosureSnapshot : null,
      lease:null, expires_at:null, finished_at:outcome.status === 'waiting' ? null : sql`now()`,
    }).where(and(eq(runs.id,job.id),eq(runs.status,'running'),eq(runs.lease,job.lease!),sql`${runs.expires_at}>now()`))
      .returning({id:runs.id})
    if (!updated) return
    await appendEvent(tx, job.id, {type:'status', status:outcome.status})
    await tx.update(threads).set({updated_at:sql`now()`}).where(eq(threads.id,job.chat_id))
    if (active && complete && (outcome.baseline || outcome.disclosureSnapshot)) {
      await tx.update(automations).set({
        baseline: outcome.baseline,
        cursor: outcome.disclosureSnapshot,
      }).where(eq(automations.id,active.id))
    }
    if (active && outcome.notify !== false) {
      const prefix = outcome.status === 'failed' ? '执行失败' : partial ? '资料不完整' : '研究更新'
      await tx.insert(notifications).values({run_id:job.id,title:`${prefix} · ${job.input.prompt.slice(0,50)}`}).onConflictDoNothing()
    }
  })
}
