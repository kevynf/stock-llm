import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { database, preferences, watchlist } from '@stockllm/database'
import { approvedMcp, mcpServer, symbol } from '../config.js'
import { market, marketForRun } from '../market.js'
import { problem, query } from '../support.js'

export function watchlistRoutes(app: FastifyInstance) {
  app.get('/watchlist',async () => database.select().from(watchlist).orderBy(watchlist.code))
  app.post('/watchlist',async request => {
    const {code,name,note} = z.object({code:symbol,name:query.max(80).optional(),note:z.string().trim().max(500).optional()}).parse(request.body)
    const [existing] = await database.select().from(watchlist).where(eq(watchlist.code,code))
    const resolved = name || existing?.name || (await market.query('search',{q:code,data_mode:'live'})).find(item => item.code === code)?.name
    if (!resolved) throw problem(422,'未找到该证券')
    return (await database.insert(watchlist).values({code,name:resolved,note:note ?? ''})
      .onConflictDoUpdate({target:watchlist.code,set:{name:resolved,note:note ?? existing?.note ?? ''}}).returning())[0]
  })
  app.delete('/watchlist/:code',async (request,reply) => {
    const {code} = z.object({code:symbol}).parse(request.params)
    await database.delete(watchlist).where(eq(watchlist.code,code))
    return reply.code(204).send()
  })
  app.get('/stocks/search',async request => market.query('search',z.object({
    q:query.max(40),data_mode:z.enum(['live','demo']).default('live'),
  }).parse(request.query)))
  app.post('/stocks/search',async (request,reply) => {
    const {q,server} = z.object({q:query.max(40),server:mcpServer}).parse(request.body)
    if (!server.market?.search) throw problem(422,'所选服务没有绑定证券搜索')
    const [saved] = await database.select().from(preferences).where(eq(preferences.id,'personal'))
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
