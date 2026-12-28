import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { storage } from '@stockllm/database'
import { deleteScoped } from '../knowledge/documents.js'
import { listRuns, thread } from '../research/runs.js'
import { paramsId, problem, query } from '../support.js'
import { deleteSessions, sessionJobs } from './sessions.js'

export function chatRoutes(app: FastifyInstance) {
  app.get('/threads', async () => (await storage.query('SELECT * FROM app.threads ORDER BY updated_at DESC LIMIT 500')).rows)
  app.post('/threads', async request => {
    const {title} = z.object({title:query.max(120).default('新对话')}).parse(request.body ?? {})
    return (await storage.query('INSERT INTO app.threads(id,title) VALUES ($1,$2) RETURNING *',[randomUUID(),title])).rows[0]
  })
  app.get('/threads/:id', async request => {
    const chatId = paramsId(request.params)
    return {...await thread(chatId),runs:await listRuns({chatId})}
  })
  app.delete('/threads/:id', async (request,reply) => {
    const id = paramsId(request.params)
    if ((await thread(id)).automation_id) throw problem(409,'请先移除关联的自动化，再删除对话')
    const jobs = await sessionJobs(id)
    if (jobs.some(job => ['queued','running'].includes(job.status))) throw problem(409,'请先停止运行中的研究')
    await deleteScoped('chat',id)
    await deleteSessions(jobs)
    await storage.query('DELETE FROM app.threads WHERE id=$1',[id])
    return reply.code(204).send()
  })
}
