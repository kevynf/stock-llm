import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Block, Run, RunEvent, RunInput } from '@stockllm/contracts'
import { storage, decodeRow, type Job, type ThreadRow, type Tx } from '@stockllm/database'
export type { Job } from '@stockllm/database'
import { problem, required, shanghaiDate } from '../support.js'
import { selectSnapshot } from './selection.js'

export const activeRuns = new Map<string, AbortController>()
type EventBody = Omit<RunEvent, 'sequence'>

export function runIssue(blocks:Block[]): Run['issue'] | undefined {
  if (blocks.some(block => block.type === 'notice' && block.reason === 'partial')) return 'partial'
  if (blocks.some(block => block.type === 'notice' && block.reason === 'no_disclosures')) return 'no_disclosures'
}

export function mergeBlock(blocks: Block[], event: EventBody) {
  if (event.block) blocks.push(event.block)
  if (event.type === 'delta' && event.text) {
    const last = blocks.at(-1)
    if (last?.type === 'text') last.text += event.text
    else blocks.push({ type: 'text', text: event.text })
  }
}

export async function thread(chatId: string) {
  const [value] = (await storage.query<ThreadRow>('SELECT * FROM app.threads WHERE id=$1 AND deleted_at IS NULL',[chatId])).rows.map(decodeRow)
  return required(value, '未找到对话')
}

function needsReplay(job: Job) {
  return job.status === 'running' || (!job.blocks.length && (job.status === 'cancelled' || job.status === 'failed'))
}

async function snapshots(jobs: Job[]): Promise<Run[]> {
  if (!jobs.length) return []
  const replay = jobs.filter(needsReplay).map(job => job.id)
  const ids = jobs.map(job=>job.id)
  const list = (keys:string[],start:number) => keys.map((_,i)=>'$'+(i+start)).join(',')
  const full = replay.length ? `run_id IN (${list(replay,ids.length+1)}) OR ` : ''
  const records = (await storage.query<{run_id:string;payload:RunEvent}>(`
    SELECT run_id,payload FROM app.run_events WHERE run_id IN (${list(ids,1)})
    AND (${full}payload->>'type' IN ('stage','tool')) ORDER BY sequence`,[...ids,...replay])).rows.map(decodeRow)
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
    return {
      ...job.input, id: job.id, chat_id: job.chat_id, status: job.status,
      created_at: job.created_at, finished_at: job.finished_at ?? undefined,
      automation_id: job.automation_id ?? undefined, revision: job.revision ?? undefined,
      trial: job.trial, error: job.error ?? undefined, sequence: job.sequence, blocks,
      issue:runIssue(blocks),
      disclosure_count:job.disclosure_snapshot ? job.disclosure_snapshot.length-job.input.codes.length : undefined,
      events: history.filter(event => event.type === 'stage' || event.type === 'tool'),
      model: job.model ?? undefined, usage: job.usage ?? undefined, decision: job.decision ?? undefined,
    }
  })
}

export async function readRun(id: string) {
  const [job] = (await storage.query<Job>('SELECT * FROM app.runs WHERE id=$1 AND chat_id IN (SELECT id FROM app.threads WHERE deleted_at IS NULL)',[id])).rows.map(decodeRow)
  return (await snapshots([required(job,'未找到本次研究')]))[0]
}

export async function listRuns(filter: {chatId?: string; automationId?: string}) {
  const rows = (await storage.query<Job>(`SELECT * FROM app.runs WHERE ${filter.chatId ? 'chat_id':'automation_id'}=$1
    ORDER BY created_at DESC,id DESC LIMIT 100`, [filter.chatId ?? filter.automationId])).rows.map(decodeRow)
  return snapshots(filter.chatId ? rows.reverse() : rows)
}

export const runQueue = new EventEmitter()

export async function submitRun<T extends string | undefined>(submit: (tx: Tx) => Promise<T>) {
  const id = await storage.transaction(submit)
  if (id) runQueue.emit('ready')
  return id
}

export async function enqueue(tx: Tx, input: RunInput, options: { automationId?: string; revision?: number; trial?: boolean } = {}) {
  await tx.lock(input.request_id,1)
  const [prior] = (await tx.query<Job>('SELECT * FROM app.runs WHERE request_id=$1',[input.request_id])).rows.map(decodeRow)
  if (prior) {
    const original = prior.input.watchlist ? { ...prior.input, codes: [] } : prior.input
    const requested = input.watchlist ? { ...input, codes: [] } : input
    if (prior.automation_id !== (options.automationId ?? null) || prior.revision !== (options.revision ?? null) ||
      prior.trial !== Boolean(options.trial) || !isDeepStrictEqual(original,requested)) {
      throw problem(409, '请求标识已用于其他研究')
    }
    return prior.id
  }
  const chatId = input.chat_id ?? randomUUID()
  if (!input.chat_id) await tx.query('INSERT INTO app.threads(id,title) VALUES ($1,$2)',[chatId,input.prompt.slice(0,48)])
  else {
    const [updated] = (await tx.query('UPDATE app.threads SET updated_at=now() WHERE id=$1 AND deleted_at IS NULL RETURNING id',[chatId])).rows
    required(updated, '未找到对话')
  }
  if (input.source_run_id) {
    const [source] = (await tx.query<Job>('SELECT * FROM app.runs WHERE id=$1 AND chat_id=$2',[input.source_run_id,chatId])).rows.map(decodeRow)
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
    const {rows:members} = await tx.query<{code:string}>('SELECT code FROM app.watchlist ORDER BY code LIMIT 21')
    const valid = members.length > 0 && members.length <= 20
    if (!valid && !input.scheduled_at) throw problem(422, '动态自选股研究需要 1 至 20 家公司')
    input = { ...input, codes: valid ? members.map(item => item.code) : [] }
  }
  const id = randomUUID()
  await tx.query(`INSERT INTO app.runs(id,chat_id,request_id,input,automation_id,revision,trial)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`,[id,chatId,input.request_id,JSON.stringify(input),options.automationId ?? null,
      options.revision ?? null,options.trial ?? false])
  return id
}

export async function appendEvent(tx: Tx, id: string, event: EventBody, lease?: string) {
  const guard = lease ? " AND lease=$2 AND status='running' AND expires_at>now()" : ''
  const [changed] = (await tx.query<{sequence:number}>(
    'UPDATE app.runs SET sequence=sequence+1 WHERE id=$1'+guard+' RETURNING sequence',lease?[id,lease]:[id])).rows
  if (!changed) throw problem(409, '研究已停止或被重新领取')
  const payload = { ...event, sequence: changed.sequence }
  await tx.query('INSERT INTO app.run_events(run_id,sequence,payload) VALUES ($1,$2,$3)',[id,changed.sequence,JSON.stringify(payload)])
}

export async function pendingEvents(id: string, after: number) {
  return (await storage.query<{payload:RunEvent}>(
    'SELECT payload FROM app.run_events WHERE run_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 200',[id,after])).rows.map(decodeRow)
}

const leaseSeconds = 90

export async function renew(job: Job) {
  const result = await storage.query(`UPDATE app.runs SET expires_at=${storage.afterSeconds(leaseSeconds)}
    WHERE id=$1 AND lease=$2 AND status='running' AND expires_at>now()`,[job.id,job.lease])
  return result.rowCount === 1
}

export async function claim() {
  return storage.transaction(async tx => {
    const [candidate] = (await tx.query<{id:string}>(`
      SELECT candidate.id FROM app.runs candidate
      JOIN app.threads thread ON thread.id=candidate.chat_id
      WHERE candidate.status='queued' AND candidate.available_at<=now()
        AND NOT EXISTS (SELECT 1 FROM app.runs busy WHERE busy.chat_id=candidate.chat_id AND busy.status='running')
      ORDER BY candidate.available_at,candidate.id LIMIT 1${tx.skipLocked}`)).rows
    if (!candidate) return
    const [job] = (await tx.query<Job>(`UPDATE app.runs SET lease=$1,expires_at=${tx.afterSeconds(leaseSeconds)},status='running',
      attempt=attempt+1 WHERE id=$2 AND status='queued' RETURNING *`,[randomUUID(),candidate.id])).rows.map(decodeRow)
    if (!job) return
    await appendEvent(tx,job.id,{type:'status',status:'running'})
    return job
  })
}

async function notify(tx:Tx,job:Job,prefix:string) {
  await tx.query('INSERT INTO app.notifications(run_id,title) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [job.id,`${prefix} · ${job.input.prompt.slice(0,50)}`])
}

export async function recover() {
  await storage.transaction(async tx => {
    const expired = await tx.query<Job>("SELECT * FROM app.runs WHERE status='running' AND expires_at<=now()"+tx.skipLocked)
    for (const job of expired.rows.map(decodeRow)) {
      const uncertainBudget = job.input.max_output_tokens !== undefined && job.model !== null
      const retry = !uncertainBudget && job.attempt < 3
      const status = retry ? 'queued' : 'failed'
      const error = uncertainBudget ? '执行中断，无法确认已消耗的输出预算，已停止自动重试。' : retry ? null : '任务多次中断，请重新发起研究'
      await tx.query(`UPDATE app.runs SET status=$1,error=$2,lease=null,expires_at=null,
        finished_at=${retry?'null':'now()'} WHERE id=$3`,[status,error,job.id])
      await appendEvent(tx,job.id,{type:'status',status})
      if (!retry && job.automation_id && !job.trial) await notify(tx,job,'执行中断')
    }
  })
}

export async function cancel(id: string) {
  await storage.transaction(async tx => {
    const result = await tx.query(`UPDATE app.runs SET status='cancelled',finished_at=now(),lease=null,expires_at=null
      WHERE id=$1 AND status IN ('running','queued','waiting')`,[id])
    if (!result.rowCount) throw problem(409,'该任务已经结束')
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
  await storage.transaction(async tx => {
    const active = job.automation_id && !job.trial && (await tx.query(
      'SELECT id FROM app.automations WHERE id=$1 AND revision=$2'+tx.forUpdate,[job.automation_id,job.revision])).rowCount
    const partial = outcome.blocks.some(block => block.type === 'notice' && block.reason === 'partial')
    const complete = outcome.status === 'complete' && !partial
    const snapshot = complete && job.trial && !job.automation_id ? outcome.disclosureSnapshot : null
    const updated = await tx.query(`UPDATE app.runs SET blocks=$1,status=$2,error=$3,usage=$4,model=$5,
      disclosure_snapshot=$6,lease=null,expires_at=null,finished_at=${outcome.status==='waiting'?'null':'now()'}
      WHERE id=$7 AND status='running' AND lease=$8 AND expires_at>now()`,[
      JSON.stringify(outcome.blocks),outcome.status,outcome.error ?? null,JSON.stringify(outcome.usage) ?? null,
      outcome.model ?? job.model,snapshot ? JSON.stringify(snapshot) : null,job.id,job.lease])
    if (!updated.rowCount) return
    await appendEvent(tx,job.id,{type:'status',status:outcome.status})
    await tx.query('UPDATE app.threads SET updated_at=now() WHERE id=$1',[job.chat_id])
    if (active && complete && (outcome.baseline || outcome.disclosureSnapshot)) {
      await tx.query(`UPDATE app.automations SET baseline=coalesce($1,baseline),cursor=coalesce($2,cursor)
        WHERE id=$3 AND revision=$4`,[outcome.baseline ?? null,JSON.stringify(outcome.disclosureSnapshot) ?? null,job.automation_id,job.revision])
    }
    if (active && outcome.notify !== false) {
      await notify(tx,job,outcome.status === 'failed' ? '执行失败' : partial ? '资料不完整' : '研究更新')
    }
  })
}
