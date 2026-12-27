import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { DocumentInput } from '@stockllm/contracts'
import { database, pool } from '@stockllm/database'
import * as knowledge from '@stockllm/knowledge'
import { forgetContext } from '../chat/sessions.js'
import { dateValue, symbol } from '../config.js'
import { readPdf } from '../plugins/python.js'
import { paramsId, query } from '../support.js'
import { removeDocument } from './documents.js'
import { writeMemory } from './memories.js'

export function knowledgeRoutes(app: FastifyInstance) {
  app.get('/documents',async () => knowledge.listDocuments(pool))
  app.post('/documents',async request => knowledge.saveDocument(pool, request.body as DocumentInput, readPdf))
  app.get('/documents/:id',async request => {
    const { page } = z.object({page:z.coerce.number().int().positive().default(1)}).parse(request.query)
    return knowledge.readDocument(pool,paramsId(request.params),page)
  })
  app.delete('/documents/:id',async (request,reply) => {
    await removeDocument(paramsId(request.params))
    return reply.code(204).send()
  })
  app.get('/knowledge/search',async request => {
    const {q,...options} = z.object({
      q:query.max(2000),code:symbol.optional(),as_of:dateValue.optional(),chat_id:z.uuid().optional(),automation_id:z.uuid().optional(),
    }).parse(request.query)
    return knowledge.searchKnowledge(pool,q,options)
  })
  app.get('/memories',async () => knowledge.listMemories(pool))
  app.post('/memories',async request => database.transaction(tx => writeMemory(tx,request.body)))
  app.patch('/memories/:id',async request => {
    const id = paramsId(request.params)
    const value = await database.transaction(tx => writeMemory(tx,request.body,id))
    await forgetContext(['use_memory'])
    return value
  })
  app.delete('/memories/:id',async (request,reply) => {
    await knowledge.deleteMemory(pool,paramsId(request.params))
    await forgetContext(['use_memory'])
    return reply.code(204).send()
  })
}
