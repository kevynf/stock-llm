import { desc, eq, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { database, notifications, runs } from '@stockllm/database'
import { deleteScoped } from '../knowledge/documents.js'
import { readRun } from '../research/runs.js'
import { paramsId, required } from '../support.js'
import { changeAutomation, listAutomations, removeAutomation, trigger } from './service.js'

export function automationRoutes(app: FastifyInstance) {
  app.get('/automations',async () => listAutomations())
  app.patch('/automations/:id',async request => changeAutomation(paramsId(request.params),request.body))
  app.post('/automations/:id/run',async request => {
    const input = z.object({
      trial:z.boolean().default(false), revision:z.number().int().positive().optional(), request_id:z.uuid().optional(),
    }).parse(request.body ?? {})
    return readRun(required(await trigger(paramsId(request.params),input)))
  })
  app.delete('/automations/:id',async (request,reply) => {
    const id = paramsId(request.params)
    await removeAutomation(id)
    await deleteScoped('automation',id)
    return reply.code(204).send()
  })
  app.get('/notifications',async () => database.select({
    run_id:notifications.run_id,chat_id:runs.chat_id,title:notifications.title,created_at:notifications.created_at,
  }).from(notifications).innerJoin(runs,eq(runs.id,notifications.run_id))
    .where(isNull(notifications.read_at)).orderBy(desc(notifications.created_at)).limit(50))
  app.post('/notifications/:id/read', async (request,reply) => {
    await database.update(notifications).set({read_at:sql`now()`}).where(eq(notifications.run_id,paramsId(request.params)))
    return reply.code(204).send()
  })
}
