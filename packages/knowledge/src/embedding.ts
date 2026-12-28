import { z } from 'zod'
import { endpoint, isLoopback, postJson, sha256 } from './support.js'

export function embeddingConfig() {
  const base = process.env.STOCKLLM_EMBEDDING_BASE_URL?.trim()
  const model = process.env.STOCKLLM_EMBEDDING_MODEL?.trim()
  if (!base || !model) return
  try {
    const url = endpoint(base, '/embeddings')
    if (url.protocol !== 'https:' && !isLoopback(url)) return
    const version = process.env.STOCKLLM_EMBEDDING_VERSION ?? ''
    return {
      url,
      model,
      key: sha256(JSON.stringify([url.href, model, version])),
      allowQuery: isLoopback(url) || process.env.STOCKLLM_EMBEDDING_ALLOW_QUERY === 'true',
    }
  } catch {
    return
  }
}

export function embeddingConfigured(): boolean {
  return Boolean(embeddingConfig())
}

const embeddingResponse = z.object({
  data: z.array(z.object({
    index: z.number().int().nonnegative(),
    embedding: z.array(z.number().finite().min(-1e15).max(1e15)).min(1).max(8192),
  })).max(32),
})

export async function embeddings(config: NonNullable<ReturnType<typeof embeddingConfig>>, texts: string[]) {
  const vectors: number[][] = []
  let dimensions = 0
  let size = 0
  const signal = AbortSignal.timeout(texts.length === 1 ? 8_000 : 45_000)
  try {
    for (let offset = 0; offset < texts.length; offset += 32) {
      const input = texts.slice(offset, offset + 32)
      const response = await postJson(
        config.url, 'application/json', JSON.stringify({ model: config.model, input }),
        process.env.STOCKLLM_EMBEDDING_API_KEY, signal, 8 * 1024 * 1024,
      )
      const { data } = embeddingResponse.parse(response)
      if (data.length !== input.length) throw new Error()
      data.sort((left, right) => left.index - right.index)
      for (const [position, { index, embedding }] of data.entries()) {
        dimensions ||= embedding.length
        if (index !== position || embedding.length !== dimensions || !embedding.some(value => Math.abs(value) > 1e-15)) {
          throw new Error()
        }
        const vector = JSON.stringify(embedding)
        size += vector.length
        if (size > 64 * 1024 * 1024) throw new Error()
        vectors.push(embedding)
      }
    }
    return vectors
  } catch {
    console.warn('嵌入服务不可用或向量超出限制，本次使用关键词检索')
    return
  }
}
