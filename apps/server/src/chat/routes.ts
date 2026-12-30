import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { storage } from '@stockllm/database'
import { listRuns, thread } from '../research/runs.js'
import { paramsId, problem, query } from '../support.js'
import { exclusive } from '../workspace/files.js'

export function chatRoutes(app: FastifyInstance) {
  app.get('/threads', async () => (await storage.query('SELECT * FROM app.threads WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 500')).rows)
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
    await exclusive(id,async () => {
      await storage.transaction(async tx => {
        const changed = await tx.query(`UPDATE app.threads SET deleted_at=now()
          WHERE id=$1 AND deleted_at IS NULL AND automation_id IS NULL RETURNING id`,[id])
        if (!changed.rowCount) throw problem(409,'对话状态已变化')
        const busy = await tx.query("SELECT 1 FROM app.runs WHERE chat_id=$1 AND status IN ('queued','running') LIMIT 1",[id])
        if (busy.rowCount) throw problem(409,'请先停止运行中的研究')
      })
    })
    return reply.code(204).send()
  })
}
