import { setTimeout as delay } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { storage } from '@stockllm/database'
import { decide } from '../automation/service.js'
import { foregroundIntent, requestPrompt } from '../automation/intent.js'
import { scheduleIssue } from '../automation/schedule.js'
import { captureMcp, runInput } from '../config.js'
import { tileDraft } from '../genui/widgets.js'
import { paramsId, problem, required } from '../support.js'
import { cancel, enqueue, listRuns, pendingEvents, readRun, submitRun } from './runs.js'
import { symbols } from './symbols.js'

const studyRequest = runInput.safeExtend({widget:tileDraft.optional()})

export function researchRoutes(app: FastifyInstance) {
  app.post('/runs', async (request,reply) => {
    const input = studyRequest.parse(request.body)
    if (input.widget) {
      const {spec} = input.widget
      if (input.intent !== 'chat' || input.source_run_id || input.watchlist || input.use_mcp ||
        !spec.codes.length || spec.data_mode !== input.data_mode || spec.codes.length !== input.codes.length ||
        spec.codes.some(code => !input.codes.includes(code))) throw problem(422,'请核对磁贴的证券范围和数据来源')
    }
    if (input.intent === 'research' && input.codes.length !== 1) throw problem(422,'请选择一家公司')
    if (input.intent === 'compare' && input.codes.length < 2) throw problem(422,'请至少选择两家公司')
    if (foregroundIntent(input) === 'automation') {
      const issue = scheduleIssue(requestPrompt(input))
      if (issue) throw problem(422,issue)
    }
    if (!input.codes.length && !input.watchlist && (input.intent === 'chat' || input.intent === 'automation')) {
      input.codes = symbols(requestPrompt(input))
      if (input.codes.length > 20) throw problem(422,'每次最多研究 20 家公司，请缩小范围。')
    }
    const id = await submitRun(async tx => enqueue(tx,await captureMcp(tx,input)))
    return reply.code(202).send(await readRun(id))
  })
  app.get('/runs', async request => listRuns({automationId:z.object({automation_id:z.uuid()}).parse(request.query).automation_id}))
  app.get('/runs/:id', async request => readRun(paramsId(request.params)))
  app.post('/runs/:id/cancel', async request => {
    const id = paramsId(request.params)
    await cancel(id)
    return readRun(id)
  })
  app.post('/runs/:id/decisions', async request => decide(paramsId(request.params),request.body))
  app.get('/runs/:id/events', async (request,reply) => {
    const id = paramsId(request.params)
    const [job] = (await storage.query('SELECT id FROM app.runs WHERE id=$1 AND chat_id IN (SELECT id FROM app.threads WHERE deleted_at IS NULL)',[id])).rows
    required(job,'未找到本次研究')
    const after = z.object({after:z.coerce.number().int().nonnegative().default(0)}).parse(request.query).after
    const last = Number(request.headers['last-event-id'])
    let position = Math.max(after,Number.isSafeInteger(last) ? last : 0)
    reply.hijack()
    const stream = reply.raw
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) stream.setHeader(name, value)
    }
    stream.writeHead(200,{
      'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no',
    })
    stream.write(': connected\n\n')
    let heartbeat = Date.now()
    try {
      while (!stream.destroyed && !stream.writableEnded) {
        const batch = await pendingEvents(id,position)
        for (const {payload} of batch) {
          position = payload.sequence
          if (!stream.write(`id: ${position}\nevent: run\ndata: ${JSON.stringify(payload)}\n\n`)) {
            if (stream.writableLength > 4 * 1024 * 1024) return
          }
        }
        if (batch.length === 200) continue
        const [latest] = (await storage.query<{status:string;sequence:number}>('SELECT status,sequence FROM app.runs WHERE id=$1',[id])).rows
        if (!latest || (position >= latest.sequence && !['queued','running'].includes(latest.status))) {
          stream.write('event: end\ndata: {}\n\n')
          break
        }
        if (Date.now() - heartbeat > 10000) {
          stream.write(': keep-alive\n\n')
          heartbeat = Date.now()
        }
        await delay(250)
      }
    } finally {
      stream.end()
    }
  })
}
