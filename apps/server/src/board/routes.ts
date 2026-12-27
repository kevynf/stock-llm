import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { boards, database } from '@stockllm/database'
import type { Board, BoardTile, TileDraft } from '@stockllm/contracts'
import { problem, query } from '../support.js'
import { designTiles } from '../genui/planner.js'
import { snapshot, tileDraft, widgetSpec } from '../genui/widgets.js'
import { boardTiles } from './layout.js'

const personal = eq(boards.id,'personal')
const layout = z.object({revision:z.int().nonnegative(),tiles:boardTiles})
const generate = z.object({prompt:query.max(1000),data_mode:z.literal('live')})

function drawerKey({title,width,height,spec}:TileDraft) {
  return JSON.stringify([title,width,height,spec.kind,spec.codes,spec.data_mode,spec.days,spec.metric])
}

function activeBoard({revision,tiles}:Board):Board {
  return {revision,tiles:tiles.filter(tile => tile.spec.data_mode === 'live')}
}

async function changeBoard(update: (board: Board) => BoardTile[]): Promise<Board> {
  return database.transaction(async tx => {
    await tx.insert(boards).values({id:'personal',revision:0,tiles:[]}).onConflictDoNothing()
    const [current] = await tx.select().from(boards).where(personal).for('update')
    const tiles = update(activeBoard(current))
    if (tiles.length > 80) throw problem(422,'看板和抽屉最多保存 80 张磁贴，请先移除不用的磁贴。')
    if (isDeepStrictEqual(tiles,current.tiles)) return {revision:current.revision,tiles:current.tiles}
    const [saved] = await tx.update(boards).set({tiles,revision:sql`${boards.revision}+1`}).where(personal).returning()
    return {revision:saved.revision,tiles:saved.tiles}
  })
}

export function boardRoutes(app: FastifyInstance) {
  app.get('/board',async () => {
    const [board] = await database.select({revision:boards.revision,tiles:boards.tiles}).from(boards).where(personal)
    return board ? activeBoard(board) : {revision:0,tiles:[]}
  })
  app.put('/board',async request => {
    const next = layout.parse(request.body)
    return changeBoard(current => {
      if (current.revision !== next.revision) throw problem(409,'看板已在其他窗口更新，本次更改未保存。请核对最新布局后重试。')
      return next.tiles
    })
  })
  app.post('/board/tiles',async request => {
    const input = z.union([generate,z.object({tile:tileDraft})]).parse(request.body)
    const drafts = 'tile' in input ? [input.tile] : await designTiles(input.prompt,input.data_mode,AbortSignal.timeout(45000))
    return changeBoard(board => {
      const saved = new Set(board.tiles.filter(tile => !tile.position).map(drawerKey))
      const added:BoardTile[] = []
      for (const tile of drafts) {
        const key = drawerKey(tile)
        if (saved.has(key)) continue
        saved.add(key)
        added.push({...tile,id:randomUUID(),position:null})
      }
      return [...added,...board.tiles]
    })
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
