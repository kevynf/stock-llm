import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Automation, AutomationSpec, RunInput } from '@stockllm/contracts'
import { storage, type Tx } from '@stockllm/database'
import * as repository from './repository.js'
import { problem, required, shanghaiDate } from '../support.js'
import { automationSpec, captureMcp, runInput } from '../config.js'
import { activeRuns, appendEvent, enqueue, readRun, runIssue, submitRun } from '../research/runs.js'
import { nextTime, sameSchedule, scheduleWindow, type ScheduleWindow } from './clock.js'
import { interval, parseSchedule } from './schedule.js'
import { requestPrompt } from './intent.js'
import { writeMemory } from '../knowledge/memories.js'
import { copyWorkspace } from '../workspace/files.js'

export function draftFromRequest(input: RunInput, proposal?: AutomationSpec): AutomationSpec {
  const { data_mode, skill, strategy, max_steps, max_output_tokens } = input
  const prompt = requestPrompt(input)
  const watchlist = input.watchlist ?? (!input.codes.length && prompt.includes('自选'))
  const codes = watchlist ? [] : input.codes.length ? input.codes : proposal?.codes ?? []
  const common = {
    codes, watchlist, data_mode, skill, max_steps, max_output_tokens, use_memory:input.use_memory,
    use_knowledge:input.use_knowledge, document_ids:input.use_knowledge ? input.document_ids : undefined,
    use_mcp:input.use_mcp, mcp_scope:input.use_mcp ? input.mcp_scope : undefined,
  }
  if (proposal) return automationSpec.parse({
    ...proposal, ...common, strategy:proposal.trigger === 'disclosure' ? undefined : strategy,
    weekday:proposal.trigger === 'weekly' ? proposal.weekday : undefined,
  })
  const schedule = parseSchedule(prompt)
  if (!schedule) throw problem(422,'请核对执行时间和星期，例如“每周五 17:00”。')
  const cadence = prompt.match(interval)?.[0]
  const weekly = cadence?.endsWith('周') || cadence?.endsWith('星期')
  const notice = /新公告|新财报|每次(?:财报|公告)?披露|公告跟踪/.test(prompt)
  if (notice && !weekly && !codes.length && !watchlist) throw problem(422,'请指定要跟踪公告的证券代码或选择自选股。')
  const trigger = weekly ? 'weekly' : cadence?.endsWith('交易日') ? 'trading_day'
    : notice ? 'disclosure' : cadence ? 'daily'
    : /交易日|收盘/.test(prompt) ? 'trading_day' : 'manual'
  return automationSpec.parse({
    ...common, name:prompt.slice(0,32), prompt, trigger, strategy:trigger === 'disclosure' ? undefined : strategy,
    time:schedule.time, weekday:weekly ? schedule.weekday ?? 1 : undefined,
    changes_only: /只.*变|仅.*变/.test(prompt),
  })
}

function buildInput(spec: AutomationSpec, chatId: string, requestId: string): RunInput {
  return {...runInput.parse({...spec, chat_id: chatId, request_id: requestId, intent:'chat'}), trigger:spec.trigger}
}

export async function checkDocuments(tx: Tx, spec: AutomationSpec, automationId?: string) {
  if (!spec.use_knowledge || !spec.document_ids?.length) return
  const ids = [...new Set(spec.document_ids)]
  if (!await repository.permittedDocuments(tx,ids,automationId)) throw problem(422, '所选资料已撤回或不属于个人知识库与当前任务，请重新选择')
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
  const result = await submitRun(async tx => {
    const job = required(await repository.decisionRun(tx,id))
    required((await tx.query('SELECT id FROM app.threads WHERE id=$1 AND deleted_at IS NULL'+tx.forShare,[job.chat_id])).rows[0])
    if (job.status !== 'waiting' || job.decision) throw problem(409, '该请求已处理或已失效')
    const proposal = job.blocks.find(block => block.type === 'memory' || block.type === 'automation')
    if (!proposal) throw problem(409, '未找到待确认的内容')
    if (proposal.type === 'automation' && action.trial_run_id !== proposal.trial_run_id) {
      throw problem(409,'草稿已有新的试跑记录，请核对最新结果后重试')
    }
    if (action.decision === 'approved') {
      if (proposal.type === 'automation') {
        const draft = await captureMcp(tx,action.draft ?? proposal.draft)
        await checkDocuments(tx, draft)
        const trial = proposal.trial_run_id ? await repository.trialRun(tx,proposal.trial_run_id,job.chat_id) : undefined
        if (trial?.status === 'queued' || trial?.status === 'running') throw problem(409,'已有试跑正在进行，请等待结果')
        if (action.trial) {
          const trialId = await enqueue(tx,buildInput(draft,job.chat_id,randomUUID()),{trial:true})
          proposal.draft = draft
          proposal.trial_run_id = trialId
          await repository.saveProposal(tx,id,job.blocks)
          await appendEvent(tx,id,{type:'status',status:'waiting'})
          return trialId
        }
        if (trial?.status !== 'complete' || !isDeepStrictEqual(draft,proposal.draft)) {
          throw problem(409,'请先成功试跑当前草稿，再确认创建')
        }
        if (runIssue(trial.blocks)) throw problem(409,'试跑资料不完整，请检查研究范围与数据来源后重新试跑')
        if (draft.trigger === 'disclosure' && !trial.disclosure_snapshot) throw problem(409,'试跑缺少公告目录快照，请重新试跑')
        const target = randomUUID()
        await repository.insertTask(tx,randomUUID(),target,draft,nextTime(draft),trial.disclosure_snapshot ?? [])
        await copyWorkspace(job.chat_id,target)
        proposal.draft = draft
      } else {
        if (action.trial) throw problem(422, '偏好无需试运行')
        proposal.content = action.content ?? proposal.content
        await writeMemory(tx,{content:proposal.content})
      }
    }
    await repository.saveProposal(tx,id,job.blocks,action.decision)
    await appendEvent(tx,id,{type:'status',status:'complete'})
    return id
  })
  return readRun(result)
}

export async function listAutomations(): Promise<Automation[]> {
  const result = await repository.taskSummaries()
  return result.map(({spec, blocks, ...metadata}) => ({
    ...spec, ...metadata, last_issue:blocks ? runIssue(blocks) ?? null : null,
  }))
}

const changeSchema = z.object({
  revision:z.number().int().positive(), enabled:z.boolean().optional(), draft:automationSpec.optional(),
}).refine(value => value.enabled !== undefined || value.draft)

function researchScope(spec: AutomationSpec) {
  const {name, time, weekday, changes_only, trigger, ...study} = spec
  return {
    ...study, disclosure:trigger === 'disclosure', watchlist:!!spec.watchlist,
    use_memory:!!spec.use_memory, use_knowledge:!!spec.use_knowledge, use_mcp:!!spec.use_mcp,
    document_ids:spec.use_knowledge ? spec.document_ids : undefined,
    mcp_scope:spec.use_mcp ? spec.mcp_scope : undefined,
  }
}

export async function changeAutomation(id: string, body: unknown) {
  const change = changeSchema.parse(body)
  const cancelled = await storage.transaction(async tx => {
    const previous = await repository.getTask(id,tx)
    if (!previous || change.revision !== previous.task.revision) throw problem(409,'任务版本已改变，请刷新后重试')
    const current = previous.task
    const spec = change.draft ? await captureMcp(tx,change.draft) : previous.spec
    if (change.enabled && !change.draft && spec.use_mcp) {
      if (!spec.mcp_scope) throw problem(409,'请编辑任务并确认 MCP 工具授权后再启用')
      await captureMcp(tx,spec)
    }
    if (change.draft || change.enabled) await checkDocuments(tx,spec,id)
    const enabled = change.enabled ?? current.enabled
    const resetBaseline = !isDeepStrictEqual(researchScope(previous.spec),researchScope(spec))
    const keepTime = current.enabled === enabled && !resetBaseline && sameSchedule(previous.spec,spec)
    if (keepTime &&
      previous.spec.name === spec.name && previous.spec.changes_only === spec.changes_only) return []
    const revision = current.revision + 1
    const resetCursor = previous.spec.trigger !== spec.trigger || previous.spec.data_mode !== spec.data_mode
    await repository.updateTask(tx,{
      ...current, revision, enabled, next_run_at:keepTime ? current.next_run_at : enabled ? nextTime(spec) : null,
      baseline:resetBaseline ? null : current.baseline,
      cursor:resetCursor ? [] : current.cursor,
    },spec)
    return stopPending(tx,id)
  })
  for (const run of cancelled) activeRuns.get(run.id)?.abort()
  return required((await listAutomations()).find(item => item.id === id))
}

async function stopPending(tx: Tx, id: string) {
  const pending = await repository.cancelPending(tx,id)
  for (const item of pending) await appendEvent(tx,item.id,{type:'status',status:'cancelled'})
  return pending
}

export async function removeAutomation(id: string) {
  const cancelled = await storage.transaction(async tx => {
    required(await repository.deleteTask(tx,id))
    return stopPending(tx,id)
  })
  for (const run of cancelled) activeRuns.get(run.id)?.abort()
}

type TriggerOptions = { trial: boolean; revision?: number; request_id?: string; scheduled?: ScheduleWindow }

export async function trigger(id: string, { trial, revision, request_id, scheduled }: TriggerOptions) {
  return submitRun(async tx => {
    const {task,spec} = required(await repository.getTask(id,tx))
    if (scheduled) {
      if (!task.enabled || task.revision !== revision || task.next_run_at !== scheduled.first) return
      await repository.advanceSchedule(tx,id,scheduled.next)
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
  const due = await repository.dueTasks()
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
