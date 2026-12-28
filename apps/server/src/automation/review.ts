import type { Block } from '@stockllm/contracts'
import { storage } from '@stockllm/database'
import { getTask, latestReview } from './repository.js'
import type { Job, Outcome } from '../research/runs.js'
import { digest, problem } from '../support.js'
import { checkDocuments } from './service.js'

export async function loadAutomation(job: Pick<Job, 'automation_id' | 'revision'>) {
  if (!job.automation_id) return
  const record = await getTask(job.automation_id)
  if (!record || record.task.revision !== job.revision) throw problem(409,'任务定义已更新，请按最新设置重新执行')
  if (record.spec.use_knowledge && record.spec.document_ids?.length) {
    await storage.transaction(tx => checkDocuments(tx,record.spec,record.task.id))
  }
  return record
}

type AutomationContext = NonNullable<Awaited<ReturnType<typeof loadAutomation>>>
type Prior = { id: string; blocks: Block[] }

export async function previousReview(automation: AutomationContext): Promise<Prior | undefined> {
  if (!automation.task.baseline) return
  return latestReview(automation.task.id)
}

export function applyReview(result: Outcome, automation: AutomationContext, prior: Prior | undefined,
  observations: string[]) {
  const stable = new Set(result.blocks.flatMap(block => block.type === 'evidence' ? [block.evidence.id] : []))
  const stamp = digest([[...observations].sort(),[...stable].sort(),!stable.size ? result.blocks : []])
  const changed = automation.task.baseline !== stamp
  result.notify = changed || !automation.spec.changes_only
  result.baseline = stamp
  const previous = new Set(prior?.blocks.flatMap(block => block.type === 'evidence' ? [block.evidence.id] : []))
  result.blocks.unshift({
    type:'review', changed, previous_run_id:prior?.id,
    added:prior ? [...stable].filter(id => !previous.has(id)).length : undefined,
    removed:prior ? [...previous].filter(id => !stable.has(id)).length : undefined,
  })
}
