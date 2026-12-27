import type { FastifyInstance } from 'fastify'

export async function serveDevelopment(app: FastifyInstance, root: string) {
  const { createServer } = await import('vite')
  const vite = await createServer({
    root,
    appType:'spa',
    configLoader:'runner',
    server:{ middlewareMode:true, hmr:{ server:app.server }, cors:false },
  })
  app.addHook('preClose',async () => { await vite.close() })
  app.route({
    method:['GET','HEAD'],
    url:'/*',
    handler(request,reply) {
      if (/^\/api(?:[/?]|$)/.test(request.url)) return reply.callNotFound()
      reply.hijack()
      const res = reply.raw
      const fallback = (error?: unknown) => {
        if (res.writableEnded || res.destroyed) return
        if (!res.headersSent) {
          res.statusCode = error ? 500 : 404
          res.setHeader('content-type','text/plain; charset=utf-8')
        }
        res.end(request.method === 'HEAD' ? undefined : error ? '开发页面加载失败' : '未找到页面')
      }
      try {
        vite.middlewares(request.raw,res,fallback)
      } catch (error) {
        fallback(error)
      }
    },
  })
}
