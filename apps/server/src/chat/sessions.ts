import { deleteSession } from '@stockllm/agent'
import { decodeRow, storage } from '@stockllm/database'
import { activeRuns, type Job } from '../research/runs.js'
import { digest } from '../support.js'

export function sessionKey(job: Pick<Job,'id'|'input'|'chat_id'|'trial'|'automation_id'>) {
  const input = job.input
  if (job.automation_id || job.trial) return job.id
  return digest([job.chat_id, input.data_mode, input.as_of, input.codes, input.use_memory ?? false,
    input.use_knowledge ?? false, input.document_ids ?? null, input.use_mcp ?? false, input.skill,
    ...(input.mcp_scope?.length ? [input.mcp_scope] : [])])
}

export async function sessionJobs(chatId?: string) {
  const {rows} = await storage.query<Pick<Job,'id'|'chat_id'|'automation_id'|'trial'|'input'|'status'>>(
    'SELECT id,chat_id,automation_id,trial,input,status FROM app.runs'+(chatId ? ' WHERE chat_id=$1' : ''),chatId ? [chatId] : [])
  return rows.map(decodeRow)
}

export async function deleteSessions(jobs: Parameters<typeof sessionKey>[0][]) {
  for (const key of new Set(jobs.map(sessionKey))) await deleteSession(key)
}

export async function forgetContext(scope: 'all' | ('use_memory' | 'use_knowledge')[]) {
  if (scope !== 'all' && scope.length === 0) return
  const jobs = (await sessionJobs()).filter(job => scope === 'all' || scope.some(field => job.input[field]))
  for (const job of jobs) activeRuns.get(job.id)?.abort()
  await deleteSessions(jobs)
}
