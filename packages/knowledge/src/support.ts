import { createHash } from 'node:crypto'
import { z } from 'zod'

export class KnowledgeError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
  }
}

export function validate<Output>(schema: z.ZodType<Output>, input: unknown, message: string): Output {
  const result = schema.safeParse(input)
  if (!result.success) throw new KnowledgeError(400, message)
  return result.data
}

export const identifier = z.uuid()
export const stockCode = z.string().regex(/^[0-9]{6}$/)
export const calendarDate = z.iso.date().refine(value => !value.startsWith('0000'))
export const plainText = z.string().trim().min(1).refine(value => !value.includes('\0'))

export function sha256(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex')
}

export function isLoopback(url: URL) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

export function endpoint(base: string, suffix: string) {
  const url = new URL(base)
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) {
    throw new KnowledgeError(503, '服务地址配置无效')
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + suffix
  return url
}

export async function postJson(
  url: URL, contentType: string, body: BodyInit, token: string | undefined, signal: AbortSignal, limit: number,
): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': contentType,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body,
    signal,
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    if (response.status === 413) throw new KnowledgeError(413, '文档超过解析容量，请拆分后再导入')
    if (response.status === 422) throw new KnowledgeError(422, 'PDF 已加密、损坏或没有可提取的文字')
    throw new KnowledgeError(503, '服务暂时不可用')
  }
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new KnowledgeError(413, '解析结果超过容量限制')
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
