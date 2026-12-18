import { timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import { ZodError } from 'zod'
import { pool, marketPool } from '@stockllm/database'
import { stopPlugin } from './plugins/python.js'
import { problem } from './support.js'
import { routes } from './routes.js'
import { startWorker } from './research/worker.js'

const host = process.env.STOCKLLM_HOST || '127.0.0.1'
const port = Number(process.env.STOCKLLM_PORT || 8768)
const token = process.env.STOCKLLM_APP_TOKEN?.trim()
const local = ['127.0.0.1','localhost','::1']
const root = resolve(process.env.STOCKLLM_WEB_ROOT || '../web/dist')
const {version} = JSON.parse(await readFile(new URL('../../../package.json',import.meta.url),'utf8'))
const origins = new Set([
  ...[port,5173,4173].flatMap(value => [`http://127.0.0.1:${value}`,`http://localhost:${value}`]),
  ...(process.env.STOCKLLM_APP_ORIGINS || '').split(',').filter(Boolean),
])
if (!local.includes(host) && !token && process.env.STOCKLLM_LOCAL_PROXY !== '1') {
  throw new Error('非本机监听需要设置 STOCKLLM_APP_TOKEN')
}
if (!process.env.DATABASE_URL) throw new Error('缺少 DATABASE_URL，请先执行 PostgreSQL 初始化')
process.env.STOCKLLM_STATE_DIR = resolve(process.env.STOCKLLM_STATE_DIR || '../../.stockllm-state')
process.env.STOCKLLM_SKILLS_DIR = resolve(process.env.STOCKLLM_SKILLS_DIR || '../../skills')
await mkdir(process.env.STOCKLLM_STATE_DIR,{ recursive:true,mode:0o700 })
await pool.query('SELECT 1 FROM app.runs, app.document_chunks LIMIT 0')

const app = Fastify({ bodyLimit:12 * 1024 * 1024, requestTimeout: 130000, logger:false })
await app.register(cors, {origin:[...origins], methods:['GET','POST','PATCH','DELETE','PUT','OPTIONS']})
app.addHook('onRequest', async (request,reply) => {
  reply.header('X-Content-Type-Options','nosniff')
  reply.header('Referrer-Policy','no-referrer')
  if (!request.url.startsWith('/api/')) return
  reply.header('Cache-Control','no-store')
  const origin = request.headers.origin
  if (origin && !origins.has(origin)) throw problem(403,'来源未获授权')
  if (request.headers['sec-fetch-site'] === 'cross-site' && !origin) throw problem(403,'不允许跨站访问')
  if (!token && !local.includes(request.hostname)) throw problem(403,'请通过本机地址访问')
  const path = request.url.split('?')[0]
  if (!token || path === '/api/v1/health') return
  const supplied = request.headers['x-stockllm-token'] || (path.endsWith('/events') && (request.query as {desktop_token?:string}).desktop_token)
  if (typeof supplied !== 'string' || Buffer.byteLength(token) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(token),Buffer.from(supplied))) throw problem(401,'应用令牌无效')
})

app.setErrorHandler((error: Error & {statusCode?:number;code?:string},request,reply) => {
  if (reply.sent) return
  if (error instanceof ZodError) {
    const fields = error.issues.map(issue => issue.path.join('.')).filter(Boolean).slice(0,3)
    return reply.code(422).send({detail:`请检查输入内容${fields.length ? `（${fields.join('、')}）` : ''}`})
  }
  const status = error.statusCode || (error.code === '23505' ? 409 : 500)
  if (status >= 500) console.error('请求失败',request.method, request.routeOptions.url,error.name,error.code || status)
  const detail = error.statusCode && /[\u3400-\u9fff]/.test(error.message) ? error.message
    : status === 409 ? '提交内容与当前状态冲突' : status === 413 ? '文件超过大小限制' : '请求失败，请检查输入和服务状态'
  reply.code(status).send({detail})
})

app.get('/api/v1/health',async () => {
  await pool.query('select 1')
  return {status:'ok',version,protocol_version:1,capabilities:['agent-runs','desktop-session-token','system-diagnostics']}
})
await app.register(async scoped => routes(scoped), {prefix:'/api/v1'})
if (existsSync(resolve(root,'index.html'))) await app.register(fastifyStatic,{root})
await app.listen({host,port})
const stop = startWorker()
console.log(`StockLLM ${version} · http://${host}:${port}`)

async function shutdown() {
  await stop()
  await app.close()
  stopPlugin()
  await Promise.all([pool.end(),marketPool?.end()])
}

process.once('SIGTERM',shutdown)
process.once('SIGINT',shutdown)
