import type { Storage } from '@stockllm/contracts/storage'
import type { Memory } from '@stockllm/contracts'
import { identifier, KnowledgeError, validate } from './support.js'
import { keywords } from './text.js'

export { listDocuments, saveDocument, readDocument, deleteDocument } from './documents.js'
export { searchKnowledge } from './search.js'
export { embeddingConfigured } from './embedding.js'

interface MemoryRow extends Omit<Memory, 'updated_at' | 'enabled'> {
  enabled: boolean | number
  updated_at: Date | string
}

function memoryInfo(row: MemoryRow): Memory {
  if (!row) throw new KnowledgeError(404, '记忆不存在或已删除')
  return { id: row.id, content: row.content, enabled: Boolean(row.enabled), updated_at: new Date(row.updated_at).toISOString() }
}

export async function listMemories(pool: Storage): Promise<Memory[]> {
  const result = await pool.query<MemoryRow>(
    'SELECT id, content, enabled, updated_at FROM app.memories ORDER BY updated_at DESC, id',
  )
  return result.rows.map(memoryInfo)
}

export async function recallMemories(pool: Storage, query: string) {
  const { rows } = await pool.query<{content:string}>(
    `SELECT content FROM app.memories WHERE enabled GROUP BY content ORDER BY max(updated_at) DESC, content`,
  )
  const terms = new Set(keywords(query))
  const ranked = rows.map(({content}) => ({
    content, score: keywords(content).filter(word => terms.has(word)).length,
  })).sort((left, right) => right.score - left.score)
  const selected: string[] = []
  let remaining = 6000
  for (const {content} of ranked) {
    if (selected.length === 12) break
    if (content.length > remaining) continue
    selected.push(content)
    remaining -= content.length
  }
  return selected
}

export async function deleteMemory(pool: Storage, id: string): Promise<void> {
  const key = validate(identifier, id, '记忆标识无效')
  const result = await pool.query('DELETE FROM app.memories WHERE id = $1', [key])
  if (!result.rowCount) throw new KnowledgeError(404, '记忆不存在或已删除')
}
