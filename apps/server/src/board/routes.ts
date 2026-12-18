import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { boards, database } from '@stockllm/database'
import type { Board, BoardTile } from '@stockllm/contracts'
import { problem, query } from '../support.js'
import { designTiles } from '../genui/planner.js'
import { snapshot, tileDraft, widgetSpec } from '../genui/widgets.js'
import { boardTiles } from './layout.js'

const personal = eq(boards.id,'personal')
const layout = z.object({revision:z.int().nonnegative(),tiles:boardTiles})
const generate = z.object({prompt:query.max(1000),data_mode:z.enum(['demo','live'])})

async function changeBoard(update: (board: Board) => BoardTile[]): Promise<Board> {
  return database.transaction(async tx => {
    await tx.insert(boards).values({id:'personal',revision:0,tiles:[]}).onConflictDoNothing()
    const [current] = await tx.select().from(boards).where(personal).for('update')
    const tiles = update(current)
    if (tiles.length > 80) throw problem(422,'看板和抽屉最多保存 80 张磁贴，请先移除不用的磁贴。')
    const [saved] = await tx.update(boards).set({tiles,revision:sql`${boards.revision}+1`}).where(personal).returning()
    return {revision:saved.revision,tiles:saved.tiles}
  })
}

export function boardRoutes(app: FastifyInstance) {
  app.get('/board',async () => {
    const [board] = await database.select({revision:boards.revision,tiles:boards.tiles}).from(boards).where(personal)
    return board ?? {revision:0,tiles:[]}
  })
  app.put('/board',async request => {
    const next = layout.parse(request.body)
    return changeBoard(current => {
      if (current.revision !== next.revision) throw problem(409,'看板已在其他窗口更新，已重新加载，请重试。')
      return next.tiles
    })
  })
  app.post('/board/tiles',async request => {
    const input = z.union([generate,z.object({tile:tileDraft})]).parse(request.body)
    const drafts = 'tile' in input ? [input.tile] : await designTiles(input.prompt,input.data_mode,AbortSignal.timeout(45000))
    const added = drafts.map(tile => ({...tile,id:randomUUID(),position:null}))
    return changeBoard(board => [...added,...board.tiles])
  })
  app.post('/board/data',async (request,reply) => {
    const spec = widgetSpec.parse(request.body)
    const controller = new AbortController()
    const cancel = () => controller.abort()
    reply.raw.once('close',cancel)
    try {
      return await snapshot(spec,AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]))
    } finally {
      reply.raw.off('close',cancel)
    }
  })
}
