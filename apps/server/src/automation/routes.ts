import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { markRead, unreadNotifications } from './repository.js'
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
  app.get('/notifications',async () => unreadNotifications())
  app.post('/notifications/:id/read', async (request,reply) => {
    await markRead(paramsId(request.params))
    return reply.code(204).send()
  })
}
