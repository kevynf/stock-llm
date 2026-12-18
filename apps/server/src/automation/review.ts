import { and, eq, sql } from 'drizzle-orm'
import type { Block } from '@stockllm/contracts'
import { automations, database, revisions, runs } from '@stockllm/database'
import type { Job, Outcome } from '../research/runs.js'
import { digest, problem } from '../support.js'
import { checkDocuments } from './service.js'

export async function loadAutomation(job: Pick<Job, 'automation_id' | 'revision'>) {
  if (!job.automation_id) return
  const [record] = await database.select({ task: automations, spec:revisions.spec })
    .from(automations).innerJoin(revisions,and(eq(revisions.automation_id,automations.id),eq(revisions.revision,automations.revision)))
    .where(and(eq(automations.id,job.automation_id),eq(automations.revision,job.revision!)))
  if (!record) throw problem(409,'任务定义已更新，请按最新设置重新执行')
  if (record.spec.use_knowledge && record.spec.document_ids?.length) {
    await database.transaction(tx => checkDocuments(tx,record.spec,record.task.id))
  }
  return record
}

type AutomationContext = NonNullable<Awaited<ReturnType<typeof loadAutomation>>>
type Prior = { id: string; blocks: Block[] }

export async function previousReview(automation: AutomationContext): Promise<Prior | undefined> {
  if (!automation.task.baseline) return
  const [prior] = await database.select({id:runs.id,blocks:runs.blocks}).from(runs).where(and(
    eq(runs.automation_id,automation.task.id),eq(runs.status,'complete'),eq(runs.trial,false),
    sql`${runs.blocks} @> '[{"type":"review"}]'::jsonb`,
  )).orderBy(sql`${runs.finished_at} desc`).limit(1)
  return prior
}

export function applyReview(result: Outcome, automation: AutomationContext, prior: Prior | undefined,
  observations: string[], versions: string[]) {
  const stable = new Set(result.blocks.flatMap(block => block.type === 'evidence' ? [block.evidence.id] : []))
  const stamp = digest([[...observations].sort(),[...stable].sort(),!stable.size ? result.blocks : []])
  const changed = automation.task.baseline !== stamp
  result.notify = changed || !automation.spec.changes_only
  result.baseline = stamp
  result.versions = versions
  const previous = new Set(prior?.blocks.flatMap(block => block.type === 'evidence' ? [block.evidence.id] : []))
  result.blocks.unshift({
    type:'review', changed, previous_run_id:prior?.id,
    added:prior ? [...stable].filter(id => !previous.has(id)).length : undefined,
    removed:prior ? [...previous].filter(id => !stable.has(id)).length : undefined,
  })
}
