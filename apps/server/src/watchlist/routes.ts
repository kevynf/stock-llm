import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { storage } from '@stockllm/database'
import { approvedMcp, readSettings, mcpServer, symbol } from '../config.js'
import { market, marketForRun } from '../market.js'
import { problem, query } from '../support.js'

export function watchlistRoutes(app: FastifyInstance) {
  app.get('/watchlist',async () => (await storage.query('SELECT * FROM app.watchlist ORDER BY code')).rows)
  app.post('/watchlist',async request => {
    const {code,name,note} = z.object({code:symbol,name:query.max(80).optional(),note:z.string().trim().max(500).optional()}).parse(request.body)
    const [existing] = (await storage.query<{name:string; note:string}>('SELECT name,note FROM app.watchlist WHERE code=$1',[code])).rows
    const resolved = name || existing?.name || (await market.query('search',{q:code,data_mode:'live'})).find(item => item.code === code)?.name
    if (!resolved) throw problem(422,'未找到该证券')
    return (await storage.query(`INSERT INTO app.watchlist(code,name,note) VALUES ($1,$2,$3)
      ON CONFLICT(code) DO UPDATE SET name=excluded.name,note=excluded.note RETURNING *`,[code,resolved,note ?? existing?.note ?? ''])).rows[0]
  })
  app.delete('/watchlist/:code',async (request,reply) => {
    const {code} = z.object({code:symbol}).parse(request.params)
    await storage.query('DELETE FROM app.watchlist WHERE code=$1',[code])
    return reply.code(204).send()
  })
  app.get('/stocks/search',async request => market.query('search',z.object({
    q:query.max(40),data_mode:z.literal('live').default('live'),
  }).parse(request.query)))
  app.post('/stocks/search',async (request,reply) => {
    const {q,server} = z.object({q:query.max(40),server:mcpServer}).parse(request.body)
    if (!server.market?.search) throw problem(422,'所选服务没有绑定证券搜索')
    const saved = await readSettings()
    const authorized = approvedMcp({use_mcp:true,mcp_scope:[server]},saved?.config.mcp ?? [])
    const controller = new AbortController()
    const abort = () => controller.abort()
    reply.raw.once('close',abort)
    try {
      return await marketForRun(authorized).query('search',{q,data_mode:'live'},
        AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]))
    } finally {
      reply.raw.off('close',abort)
    }
  })
  app.get('/sources',async () => market.query('sources',{}))
}
