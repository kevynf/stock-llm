import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { Connection, Storage } from '@stockllm/contracts/storage'
import { z } from 'zod'
import type { DocumentInfo, DocumentInput } from '@stockllm/contracts'
import { embeddingConfig, embeddings } from './embedding.js'
import { calendarDate, identifier, KnowledgeError, plainText, sha256, stockCode, validate } from './support.js'
import { keywords, splitPages } from './text.js'

const maxBytes = 8 * 1024 * 1024

function publicLabel(value: string) {
  if (/[\0\r\n]|^(?:file:|[A-Za-z]:[\\/]|\\\\|\/)/i.test(value)) return false
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return true
  const url = URL.parse(value)
  return Boolean(url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
    ![...url.searchParams.keys()].some(key => /(?:token|password|signature|api[_-]?key|credential)$/i.test(key)))
}

const documentInput = z.strictObject({
  title: plainText.max(300).refine(publicLabel),
  content: z.string().min(1),
  format: z.enum(['text', 'pdf']),
  scope: z.enum(['personal', 'chat', 'automation']),
  scope_id: identifier.optional(),
  code: stockCode.optional(),
  published_at: calendarDate.optional(),
  source: z.string().trim().max(2048).refine(publicLabel).optional(),
  allow_embedding: z.boolean().optional(),
}).refine(value => (value.scope === 'personal') === (value.scope_id === undefined))

interface DocumentRow {
  id: string
  title: string
  source: string
  code: string | null
  published_at: string | null
  scope: DocumentInfo['scope']
  scope_id: string | null
  revision: number
  created_at: Date | string
  pages: number
  embedding_model: string | null
  sha256: string
}

const columns = `id, title, source, code, CAST(published_at AS text) AS published_at, scope, scope_id,
  revision, created_at, pages, embedding_model, sha256`

function documentInfo(row: DocumentRow): DocumentInfo {
  return {
    id: row.id,
    title: row.title,
    source: row.source,
    code: row.code ?? undefined,
    published_at: row.published_at ?? undefined,
    scope: row.scope,
    scope_id: row.scope_id ?? undefined,
    version: `v${row.revision}`,
    created_at: new Date(row.created_at).toISOString(),
    pages: row.pages,
    indexed: true,
  }
}

function original(input: DocumentInput) {
  const pdf = input.format === 'pdf'
  if (input.content.length > 4 * Math.ceil(maxBytes / 3)) throw new KnowledgeError(413, '文档不能超过 8 MiB')
  const bytes = Buffer.from(input.content, pdf ? 'base64' : 'utf8')
  if (bytes.length > maxBytes) throw new KnowledgeError(413, '文档不能超过 8 MiB')
  if (pdf && (bytes.toString('base64') !== input.content || bytes.toString('ascii', 0, 5) !== '%PDF-')) {
    throw new KnowledgeError(422, '请上传有效的 PDF 文件')
  }
  if (!pdf && (input.content.includes('\0') || !input.content.trim() || bytes.toString() !== input.content)) {
    throw new KnowledgeError(422, '请提供有效的 UTF-8 文本')
  }
  return bytes
}

type DocumentParser = (bytes:Buffer,signal:AbortSignal) => Promise<string[]>

async function originalPath(id: string, create = false) {
  const root = process.env.STOCKLLM_STATE_DIR
  if (!root || !isAbsolute(root)) throw new KnowledgeError(500, '请配置应用数据目录')
  const directory = join(root, 'documents')
  if (create) await mkdir(directory, { mode: 0o700, recursive: true })
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new KnowledgeError(500, '原件目录不可用')
  return join(directory, validate(identifier, id, '文档标识无效'))
}

function prepareChunks(
  pool: Storage, chunks: ReturnType<typeof splitPages>, metadata: string, vectors?: number[][],
) {
  return chunks.map((chunk, index) => {
    const vector = vectors?.[index]
    return {
      ...chunk,
      terms: keywords((index === 0 ? metadata + ' ' : '') + chunk.body).join(' '),
      embedding: !vector ? null : pool.dialect === 'sqlite'
        ? Buffer.from(new Float32Array(vector).buffer)
        : JSON.stringify(vector),
    }
  })
}

async function insertChunks(client: Connection, documentId: string, chunks: ReturnType<typeof prepareChunks>) {
  if (client.dialect === 'sqlite') {
    for (const chunk of chunks) {
      await client.query(
        'INSERT INTO app.document_chunks (id, document_id, page, ordinal, body, keywords, embedding) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [chunk.id, documentId, chunk.page, chunk.ordinal, chunk.body, chunk.terms, chunk.embedding],
      )
    }
    return
  }
  for (let offset = 0; offset < chunks.length; offset += 64) {
    const batch = chunks.slice(offset, offset + 64)
    await client.query(
      `INSERT INTO app.document_chunks (id, document_id, page, ordinal, body, keywords, embedding)
       SELECT id, $1, page, ordinal, body, array_to_tsvector(string_to_array(terms, ' ')), embedding::vector
       FROM jsonb_to_recordset($2::jsonb) AS parts(
         id text, page integer, ordinal integer, body text, terms text, embedding text
       )`,
      [documentId, JSON.stringify(batch)],
    )
  }
}

const visible = "(scope <> 'chat' OR scope_id IN (SELECT id FROM app.threads WHERE deleted_at IS NULL))"

export async function listDocuments(pool: Storage): Promise<DocumentInfo[]> {
  const result = await pool.query<DocumentRow>(`SELECT ${columns} FROM app.documents WHERE ${visible} ORDER BY created_at DESC, id`)
  return result.rows.map(documentInfo)
}

export async function saveDocument(pool: Storage, input: DocumentInput, parser: DocumentParser): Promise<DocumentInfo> {
  const value = validate(documentInput, input, '请检查标题、来源、文档格式、公开日期、证券代码和资料范围')
  if (value.scope !== 'personal') {
    const statement = value.scope === 'chat'
      ? 'SELECT 1 FROM app.threads WHERE id = $1 AND deleted_at IS NULL'
      : 'SELECT 1 FROM app.automations WHERE id = $1'
    const scope = await pool.query(statement, [value.scope_id])
    if (!scope.rowCount) throw new KnowledgeError(404, '指定对话或任务不存在')
  }
  const bytes = original(value)
  const source = value.source || value.title
  const id = randomUUID()
  const path = await originalPath(id, true).catch(() => {
    throw new KnowledgeError(500, '请检查应用数据目录的配置与权限')
  })
  const series = sha256(JSON.stringify([value.scope, value.scope_id, value.code, value.title.normalize('NFKC')]))
  const digest = sha256(bytes)
  const pages = value.format === 'pdf' ? await parser(bytes,AbortSignal.timeout(45_000)) : [value.content]
  if (pages.length > 1000 || pages.reduce((total,page) => total+Buffer.byteLength(page),0) > maxBytes) {
    throw new KnowledgeError(413,'PDF 页数超过 1000 页或提取文字超过 8 MiB')
  }
  const chunks = splitPages(pages)
  const config = value.allow_embedding ? embeddingConfig() : undefined
  const vectors = config ? await embeddings(config, chunks.map(chunk => chunk.body)) : undefined
  const model = vectors ? config?.key : null
  const metadata = [value.title, value.code, value.published_at].filter(Boolean).join(' ')
  const prepared = prepareChunks(pool, chunks, metadata, vectors)
  let created = false
  try {
    const file = await open(path, 'wx', 0o600)
    created = true
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    const saved = await pool.transaction(async client => {
      await client.lock(series, 0)
      const latest = await client.query<DocumentRow & { allow_embedding: boolean | number }>(
        `SELECT ${columns}, allow_embedding FROM app.documents WHERE series_key = $1 ORDER BY revision DESC LIMIT 1`,
        [series],
      )
      const previous = latest.rows[0]
      if (previous && previous.sha256 === digest && previous.source === source &&
        previous.published_at === (value.published_at ?? null) && Boolean(previous.allow_embedding) === Boolean(value.allow_embedding) &&
        previous.embedding_model === model) {
        return documentInfo(previous)
      }
      const result = await client.query<DocumentRow>(
        `INSERT INTO app.documents (
           id, title, source, code, published_at, scope, scope_id, format, series_key, revision, sha256,
           pages, allow_embedding, embedding_model
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING ${columns}`,
        [id, value.title, source, value.code ?? null, value.published_at ?? null, value.scope, value.scope_id ?? null, value.format,
          series, (previous?.revision ?? 0) + 1, digest, pages.length, Boolean(value.allow_embedding), model],
      )
      await insertChunks(client, id, prepared)
      return documentInfo(result.rows[0])
    })
    if (saved.id !== id) await rm(path, { force: true })
    return saved
  } catch (error) {
    if (created) await rm(path, { force: true })
    if (error instanceof KnowledgeError) throw error
    throw new KnowledgeError(500, '无法保存文档，请检查数据库与原件目录')
  }
}

export async function readDocument(pool: Storage, id: string, page: number): Promise<{ document: DocumentInfo; text: string }> {
  const key = validate(identifier, id, '文档标识无效')
  const number = validate(z.number().int().min(1).max(1000), page, '页码无效')
  const result = await pool.query<DocumentRow & { text: string | null }>(
    `SELECT ${columns}, (
       SELECT string_agg(body, '' ORDER BY ordinal) FROM app.document_chunks WHERE document_id = $1 AND page = $2
     ) AS text FROM app.documents WHERE id = $1 AND ${visible}`,
    [key, number],
  )
  const row = result.rows[0]
  if (!row) throw new KnowledgeError(404, '文档不存在或已撤回')
  if (number > row.pages) throw new KnowledgeError(404, '此版本没有该页')
  try {
    const path = await originalPath(key)
    const info = await lstat(path)
    if (info.isFile() && info.size <= maxBytes && sha256(await readFile(path)) === row.sha256) {
      return { document: documentInfo(row), text: row.text ?? '' }
    }
  } catch {
    throw new KnowledgeError(410, '该版本原件已不可用')
  }
  throw new KnowledgeError(410, '该版本原件校验失败')
}

export async function deleteDocument(pool: Storage, id: string): Promise<void> {
  const key = validate(identifier, id, '文档标识无效')
  const result = await pool.query('DELETE FROM app.documents WHERE id = $1', [key])
  if (!result.rowCount) throw new KnowledgeError(404, '文档不存在或已撤回')
  try {
    await rm(await originalPath(key), { force: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new KnowledgeError(500, '检索权限已撤销，原件清理失败，请检查原件目录权限')
    }
  }
}
