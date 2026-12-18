import { randomUUID } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { database, runs, threads } from '@stockllm/database'
import { deleteScoped } from '../knowledge/documents.js'
import { listRuns, thread } from '../research/runs.js'
import { paramsId, problem, query } from '../support.js'
import { deleteSessions, sessionFields } from './sessions.js'

export function chatRoutes(app: FastifyInstance) {
  app.get('/threads', async () => database.select().from(threads).orderBy(desc(threads.updated_at)).limit(500))
  app.post('/threads', async request => {
    const {title} = z.object({title:query.max(120).default('新对话')}).parse(request.body ?? {})
    return (await database.insert(threads).values({id:randomUUID(),title}).returning())[0]
  })
  app.get('/threads/:id', async request => {
    const chatId = paramsId(request.params)
    return {...await thread(chatId),runs:await listRuns({chatId})}
  })
  app.delete('/threads/:id', async (request,reply) => {
    const id = paramsId(request.params)
    if ((await thread(id)).automation_id) throw problem(409,'请先移除关联的自动化，再删除对话')
    const jobs = await database.select({...sessionFields,status:runs.status}).from(runs).where(eq(runs.chat_id,id))
    if (jobs.some(job => ['queued','running'].includes(job.status))) throw problem(409,'请先停止运行中的研究')
    await deleteScoped('chat',id)
    await deleteSessions(jobs)
    await database.delete(threads).where(eq(threads.id,id))
    return reply.code(204).send()
  })
}
