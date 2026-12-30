import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { storage } from '@stockllm/database'
import { deleteSessions, sessionJobs } from '../chat/sessions.js'
import { deleteScoped } from '../knowledge/documents.js'
import { readRun, thread } from '../research/runs.js'
import { calculate, inspectLibrary } from './compute.js'
import { calculationSource, calculationTable } from './table.js'
import { digest, paramsId, problem, required } from '../support.js'
import { exclusive, sweepScratch, workspace } from './files.js'

const file = z.object({name:z.string(),version:z.string().optional()})
const save = file.extend({text:z.string(),base:z.string().optional(),confirm:z.boolean().default(false)})
const trash = async () => (await storage.query<{id:string;title:string;deleted_at:string}>(
  'SELECT id,title,deleted_at FROM app.threads WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')).rows

async function purge(all=false) {
  const cutoff = Date.now()-30*86400000
  for (const row of await trash()) {
    if (!all && !(new Date(row.deleted_at).getTime()<=cutoff)) continue
    await exclusive(row.id,async () => {
      const deleted = (await storage.query<{deleted_at:string}>('SELECT deleted_at FROM app.threads WHERE id=$1 AND deleted_at IS NOT NULL',[row.id])).rows[0]
      if (!deleted || String(deleted.deleted_at)!==String(row.deleted_at)) return
      await deleteScoped('chat',row.id)
      await deleteSessions(await sessionJobs(row.id))
      await workspace(row.id).purge()
      await storage.query('DELETE FROM app.threads WHERE id=$1 AND deleted_at IS NOT NULL',[row.id])
    })
  }
}

export function workspaceRoutes(app:FastifyInstance) {
  const sweep = async () => {
    await sweepScratch(async lease => (await storage.query(
      "SELECT 1 FROM app.runs WHERE lease=$1 AND status='running' AND expires_at>now()",[lease])).rowCount>0)
      .catch(() => app.log.warn('临时目录清理未完成'))
    await purge().catch(() => app.log.warn('回收站清理未完成'))
  }
  const timer = setInterval(sweep,3600000)
  timer.unref()
  app.addHook('onReady',async () => { await sweep() })
  app.addHook('onClose',async () => { clearInterval(timer) })
  app.get('/trash',trash)
  app.post('/runs/:id/replay',async request => {
    const run = await readRun(paramsId(request.params))
    const {source} = z.object({source:z.string()}).parse(request.body)
    const block = run.blocks.find(b=>b.type==='evidence' && b.evidence.id===source)
    if (block?.type!=='evidence' || block.evidence.source!==calculationSource ||
      run.use_knowledge || run.use_mcp || run.use_memory || run.source_run_id) throw problem(403,'此来源不能复跑')
    const entry = z.object({script:z.string(),snapshot:z.string(),version:z.string(),result:z.unknown(),windows:z.array(z.unknown()).optional(),
      window:z.object({days:z.number().int().positive().optional(),before:z.number().int().nonnegative().optional(),after:z.number().int().nonnegative().optional()}).optional(),
      sort:z.object({by:z.string(),direction:z.enum(['asc','desc'])}).optional(),table:z.unknown().optional(),
      files:z.record(z.string(),z.string()),scriptVersion:z.string(),scriptFile:z.string().optional()})
      .parse(JSON.parse(block.evidence.text))
    return exclusive(run.chat_id,async ()=>{
      await thread(run.chat_id)
      const store = workspace(run.chat_id)
      if (entry.version!==(await inspectLibrary('')).version || digest(entry.script)!==entry.scriptVersion) {
        throw problem(409,'脚本或计算库版本不一致')
      }
      const data = await store.loadSnapshot(entry.snapshot)
      const files:Record<string,string> = {}
      for (const [name,hash] of Object.entries(entry.files)) {
        files[name] = await store.read(name)
        if (digest(files[name])!==hash) throw problem(409,'输入文件已变化，请先恢复对应版本')
      }
      const replay = await calculate(entry.script,{data,files,window:entry.window},AbortSignal.timeout(2000))
      const table = calculationTable(replay.result,entry.sort)
      return {matches:digest(replay.result)===digest(entry.result) &&
        (!entry.table || digest(table ?? null)===digest(entry.table)) &&
        (!entry.windows || digest(replay.windows)===digest(entry.windows)),result:replay.result}
    })
  })
  app.delete('/trash',async (request,reply) => {
    z.object({confirm:z.literal(true)}).parse(request.body)
    await purge(true)
    return reply.code(204).send()
  })
  app.post('/trash/:id/restore',async request => {
    const id = paramsId(request.params)
    return exclusive(id,async () => required((await storage.query(
      'UPDATE app.threads SET deleted_at=NULL,updated_at=now() WHERE id=$1 AND deleted_at IS NOT NULL RETURNING id',[id])).rows[0]))
  })
  app.get('/threads/:id/files',async request => {
    const id = paramsId(request.params)
    await thread(id)
    return workspace(id).list()
  })
  app.get('/threads/:id/file',async request => {
    const id = paramsId(request.params)
    const {name,version} = file.parse(request.query)
    await thread(id)
    const text = await workspace(id).read(name,version)
    return {text,base:digest(text)}
  })
  app.put('/threads/:id/file',{bodyLimit:5*1024*1024},async (request,reply) => {
    const id = paramsId(request.params)
    const {name,text,base,confirm} = save.parse(request.body)
    await exclusive(id,async () => {
      await thread(id)
      await workspace(id).write(name,text,{base,confirm,create:!base})
    })
    return reply.code(204).send()
  })
  app.post('/threads/:id/copy',async (request,reply) => {
    const id = paramsId(request.params)
    const {target,name,confirm} = file.extend({target:z.uuid(),confirm:z.boolean().default(false)}).parse(request.body)
    if (target===id) throw problem(422,'请选择其他对话')
    const text = await exclusive(id,async () => {
      await thread(id)
      return workspace(id).read(name)
    })
    await exclusive(target,async () => {
      await thread(target)
      await workspace(target).write(name,text,{create:true,confirm})
    })
    return reply.code(204).send()
  })
}
