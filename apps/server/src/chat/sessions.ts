import { or, sql } from 'drizzle-orm'
import { deleteSession } from '@stockllm/agent'
import { database, runs } from '@stockllm/database'
import { activeRuns, type Job } from '../research/runs.js'
import { digest } from '../support.js'

export function sessionKey(job: Pick<Job,'id'|'input'|'chat_id'|'trial'|'automation_id'>) {
  const input = job.input
  if (job.automation_id || job.trial) return job.id
  return digest([job.chat_id, input.data_mode, input.as_of, input.codes, input.use_memory ?? false,
    input.use_knowledge ?? false, input.document_ids ?? [], input.use_mcp ?? false, input.skill,
    ...(input.mcp_scope?.length ? [input.mcp_scope] : [])])
}

export const sessionFields = {
  id: runs.id, chat_id: runs.chat_id, automation_id: runs.automation_id, trial: runs.trial, input: runs.input,
}

export async function deleteSessions(jobs: Parameters<typeof sessionKey>[0][]) {
  for (const key of new Set(jobs.map(sessionKey))) await deleteSession(key)
}

export async function forgetContext(scope: 'all' | ('use_memory' | 'use_knowledge')[]) {
  if (scope !== 'all' && scope.length === 0) return
  const condition = scope === 'all' ? undefined : or(...scope.map(field => sql`input->>${field} = 'true'`))
  const jobs = await database.select(sessionFields).from(runs).where(condition)
  for (const job of jobs) activeRuns.get(job.id)?.abort()
  await deleteSessions(jobs)
}
