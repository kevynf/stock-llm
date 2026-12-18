import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { and, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Automation, AutomationSpec, RunInput } from '@stockllm/contracts'
import { automations, database, revisions, runs, threads, type Tx } from '@stockllm/database'
import { problem, required, shanghaiDate } from '../support.js'
import { automationSpec, captureMcp, runInput } from '../config.js'
import { appendEvent, enqueue, readRun } from '../research/runs.js'
import { nextTime, scheduleWindow, type ScheduleWindow } from './clock.js'
import { writeMemory } from '../knowledge/memories.js'

export function draftFromRequest(input: RunInput): AutomationSpec {
  const { prompt, codes, data_mode, skill, strategy, max_steps, max_output_tokens } = input
  const days = '一二三四五六日'
  const weekly = prompt.match(/每(?:周|星期)([一二三四五六日天])/)
  const clock = prompt.match(/(下午|晚上|上午)?\s*(\d{1,2})(?:[：:点时])(\d{1,2})?/)
  let hour = Number(clock?.[2] ?? 16)
  if (['下午','晚上'].includes(clock?.[1] || '') && hour < 12) hour += 12
  const time = `${String(hour).padStart(2,'0')}:${(clock?.[3] || '00').padStart(2,'0')}`
  return automationSpec.parse({
    name: prompt.slice(0,32), prompt, codes, data_mode, skill, strategy, max_steps, max_output_tokens,
    trigger: weekly || /每周/.test(prompt) ? 'weekly' : /交易日|收盘/.test(prompt) ? 'trading_day'
      : /新公告|新财报|披露/.test(prompt) && (codes.length || /自选/.test(prompt)) ? 'disclosure'
      : /每日|每天/.test(prompt) ? 'daily' : 'manual',
    time, weekday: weekly ? days.indexOf(weekly[1].replace('天','日')) + 1 : /每周/.test(prompt) ? 1 : undefined,
    watchlist: input.watchlist || /自选/.test(prompt),
    changes_only: /只.*变|仅.*变/.test(prompt), use_memory:input.use_memory,
    use_knowledge:input.use_knowledge, use_mcp:input.use_mcp, document_ids:input.document_ids,
  })
}

function buildInput(spec: AutomationSpec, chatId: string, requestId: string): RunInput {
  return {...runInput.parse({...spec, chat_id: chatId, request_id: requestId, intent:'chat'}), trigger:spec.trigger}
}

export async function checkDocuments(tx: Tx, spec: AutomationSpec, automationId?: string) {
  if (!spec.use_knowledge || !spec.document_ids?.length) return
  const ids = [...new Set(spec.document_ids)]
  const permitted = await tx.execute(sql`
    SELECT id FROM app.documents
    WHERE id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})
      AND (scope='personal' OR (scope='automation' AND scope_id=${automationId ?? null}))
    FOR SHARE`)
  if (permitted.rows.length !== ids.length) throw problem(422, '所选资料已撤回或不属于个人知识库与当前任务，请重新选择')
}

async function createAutomation(tx: Tx, spec: AutomationSpec) {
  const id = randomUUID()
  const chatId = randomUUID()
  await tx.insert(threads).values({ id: chatId, title: spec.name, automation_id:id })
  await tx.insert(automations).values({ id, chat_id:chatId, enabled:true, revision:1, next_run_at:nextTime(spec) })
  await tx.insert(revisions).values({automation_id:id, revision:1, spec})
  return id
}

const decisionSchema = z.object({
  decision: z.enum(['approved','rejected']),
  draft: automationSpec.optional(),
  content: z.string().trim().min(1).max(2000).optional(),
  trial: z.boolean().optional(),
  trial_run_id: z.uuid().optional(),
})

export async function decide(id: string, body: unknown) {
  const action = decisionSchema.parse(body)
  const result = await database.transaction(async tx => {
    const [record] = await tx.select().from(runs).where(eq(runs.id, id)).for('update')
    const job = required(record)
    if (job.status !== 'waiting' || job.decision) throw problem(409, '该请求已处理或已失效')
    const proposal = job.blocks.find(block => block.type === 'memory' || block.type === 'automation')
    if (!proposal) throw problem(409, '未找到待确认的内容')
    if (action.decision === 'approved') {
      if (proposal.type === 'automation') {
        const draft = await captureMcp(tx,action.draft ?? proposal.draft)
        await checkDocuments(tx, draft)
        const [trial] = proposal.trial_run_id ? await tx.select({status:runs.status}).from(runs).where(and(
          eq(runs.id,proposal.trial_run_id),eq(runs.chat_id,job.chat_id),eq(runs.trial,true),
        )) : []
        if (trial?.status === 'queued' || trial?.status === 'running') throw problem(409,'已有试跑正在进行，请等待结果')
        if (action.trial) {
          const trialId = await enqueue(tx,buildInput(draft,job.chat_id,randomUUID()),{trial:true})
          proposal.draft = draft
          proposal.trial_run_id = trialId
          await tx.update(runs).set({blocks:job.blocks}).where(eq(runs.id,id))
          await appendEvent(tx,id,{type:'status',status:'waiting'})
          return trialId
        }
        if (trial?.status !== 'complete' || action.trial_run_id !== proposal.trial_run_id || !isDeepStrictEqual(draft,proposal.draft)) {
          throw problem(409,'请先成功试跑当前草稿，再确认创建')
        }
        await createAutomation(tx,draft)
        proposal.draft = draft
      } else {
        if (action.trial) throw problem(422, '偏好无需试运行')
        proposal.content = action.content ?? proposal.content
        await writeMemory(tx,{content:proposal.content})
      }
    }
    await tx.update(runs).set({blocks:job.blocks, status:'complete', decision:action.decision, finished_at:sql`now()`})
      .where(eq(runs.id,id))
    await appendEvent(tx,id,{type:'status',status:'complete'})
    return id
  })
  return readRun(result)
}

const revisionKey = and(eq(automations.id,revisions.automation_id),eq(automations.revision,revisions.revision))

export async function listAutomations() {
  const result = await database.select({
    id:automations.id,chat_id:automations.chat_id,enabled:automations.enabled,
    revision:automations.revision,next_run_at:automations.next_run_at,spec:revisions.spec,
    last_run_at:sql<string | null>`(SELECT created_at::text FROM app.runs WHERE automation_id=${automations.id} AND NOT trial ORDER BY created_at DESC LIMIT 1)`,
    last_status:sql<Automation['last_status']>`(SELECT status FROM app.runs WHERE automation_id=${automations.id} AND NOT trial ORDER BY created_at DESC LIMIT 1)`,
  }).from(automations).innerJoin(revisions, revisionKey).orderBy(desc(automations.created_at))
  return result.map(({spec, ...metadata}) => ({...spec, ...metadata}))
}

const changeSchema = z.object({
  revision:z.number().int().positive(), enabled:z.boolean().optional(), draft:automationSpec.optional(),
}).refine(value => value.enabled !== undefined || value.draft)

export async function changeAutomation(id: string, body: unknown) {
  const change = changeSchema.parse(body)
  await database.transaction(async tx => {
    const [current] = await tx.select().from(automations).where(eq(automations.id,id)).for('update')
    if (!current || change.revision !== current.revision) throw problem(409,'任务版本已改变，请刷新后重试')
    const [previous] = await tx.select().from(revisions).where(and(eq(revisions.automation_id,id),eq(revisions.revision,current.revision)))
    const spec = change.draft ? await captureMcp(tx,change.draft) : previous.spec
    if (change.enabled && !change.draft && spec.use_mcp) {
      if (!spec.mcp_scope) throw problem(409,'请编辑任务并确认 MCP 工具授权后再启用')
      await captureMcp(tx,spec)
    }
    if (change.draft || change.enabled) await checkDocuments(tx,spec,id)
    const revision = current.revision + 1
    const enabled = change.enabled ?? current.enabled
    await tx.insert(revisions).values({automation_id:id, revision, spec})
    await tx.update(automations).set({
      revision, enabled, next_run_at:enabled ? nextTime(spec) : null,
      ...(change.draft ? { baseline:null, cursor:[] } : {}),
    }).where(eq(automations.id,id))
    await tx.update(threads).set({title:spec.name}).where(eq(threads.id,current.chat_id))
    await stopPending(tx,id)
  })
  return required((await listAutomations()).find(item => item.id === id))
}

async function stopPending(tx: Tx, id: string) {
  const pending = await tx.update(runs).set({
    status:'cancelled',finished_at:sql`now()`,lease:null,expires_at:null,
  }).where(and(eq(runs.automation_id,id),sql`${runs.status} in ('queued','running','waiting')`)).returning({id:runs.id})
  for (const item of pending) await appendEvent(tx,item.id,{type:'status',status:'cancelled'})
}

export async function removeAutomation(id: string) {
  await database.transaction(async tx => {
    const [deleted] = await tx.delete(automations).where(eq(automations.id,id)).returning()
    required(deleted)
    await stopPending(tx,id)
    await tx.update(threads).set({automation_id:null}).where(eq(threads.id,deleted.chat_id))
  })
}

type TriggerOptions = { trial: boolean; revision?: number; request_id?: string; scheduled?: ScheduleWindow }

export async function trigger(id: string, { trial, revision, request_id, scheduled }: TriggerOptions) {
  return database.transaction(async tx => {
    const [item] = await tx.select({task:automations, spec:revisions.spec})
      .from(automations).innerJoin(revisions,revisionKey).where(eq(automations.id,id)).for('update')
    const {task,spec} = required(item)
    if (scheduled) {
      if (!task.enabled || task.revision !== revision || task.next_run_at !== scheduled.first) return
      await tx.update(automations).set({next_run_at:scheduled.next}).where(eq(automations.id,id))
      if (!scheduled.latest) return
    } else {
      if (revision !== undefined && task.revision !== revision) throw problem(409,'任务版本已改变，请刷新后重新确认')
      if (!trial && !task.enabled) throw problem(409,'任务已暂停，请先启用或选择试运行')
      if (spec.use_mcp) {
        if (!spec.mcp_scope) throw problem(409,'请编辑任务并确认 MCP 工具授权后再运行')
        await captureMcp(tx,spec)
      }
      await checkDocuments(tx,spec,id)
    }
    const key = scheduled ? `scheduled/${id}/${task.revision}/${scheduled.latest}` : `manual/${id}/${request_id ?? randomUUID()}`
    const input = buildInput(spec,task.chat_id,key)
    if (scheduled?.latest) {
      input.scheduled_at = scheduled.latest
      input.as_of = shanghaiDate(new Date(scheduled.latest))
      if (Date.parse(scheduled.first) < Date.parse(scheduled.latest)) input.catch_up_from = new Date(scheduled.first).toISOString()
    }
    return enqueue(tx,input,{automationId:id,revision:task.revision,trial})
  })
}

export async function schedule() {
  const due = await database.select({id:automations.id, revision:automations.revision, due:automations.next_run_at, spec:revisions.spec})
    .from(automations).innerJoin(revisions,revisionKey)
    .where(and(eq(automations.enabled,true),sql`${automations.next_run_at} <= now()`)).orderBy(automations.next_run_at).limit(20)
  const windowFor = scheduleWindow(new Date())
  await Promise.all(due.map(async item => {
    if (!item.due) return
    try {
      const scheduled = await windowFor(item.spec,item.due)
      await trigger(item.id,{trial:false,revision:item.revision,scheduled})
    } catch {
      console.error('计划任务暂时无法提交，下一轮重试',item.id)
    }
  }))
}
