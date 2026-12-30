import type { Storage } from '@stockllm/contracts/storage'
import { z } from 'zod'
import type { Evidence } from '@stockllm/contracts'
import { embeddingConfig, embeddings } from './embedding.js'
import { calendarDate, identifier, plainText, stockCode, validate } from './support.js'
import { keywords } from './text.js'

const searchOptions = z.strictObject({
  code: stockCode.optional(),
  codes: z.array(stockCode).min(1).max(20).optional(),
  as_of: calendarDate.optional(),
  chat_id: identifier.optional(),
  automation_id: identifier.optional(),
  document_ids: z.array(identifier).max(500).optional(),
})

const postgresVisible = `
  SELECT DISTINCT ON (series_key) id, title, source, code, published_at, created_at, revision, embedding_model
  FROM app.documents
  WHERE ($1::text IS NULL OR code = $1)
    AND ($6::text[] IS NULL OR code IS NULL OR code = ANY($6))
    AND ($2::date IS NULL OR published_at <= $2)
    AND (published_at IS NULL OR published_at <= (now() AT TIME ZONE 'Asia/Shanghai')::date)
    AND ($5::text[] IS NULL OR id = ANY($5))
    AND (
      scope = 'personal'
      OR (scope = 'chat' AND $4::text IS NULL AND scope_id = $3::text
          AND EXISTS (SELECT 1 FROM app.threads WHERE id = $3 AND deleted_at IS NULL))
      OR (scope = 'automation' AND scope_id = $4
          AND EXISTS (SELECT 1 FROM app.automations WHERE id = $4 AND ($3 IS NULL OR chat_id = $3)))
    )
  ORDER BY series_key, coalesce(published_at, (created_at AT TIME ZONE 'Asia/Shanghai')::date) DESC, revision DESC`

const postgresCandidates = `
  lexical AS (
    SELECT chunk.id, row_number() OVER (
      ORDER BY (strpos(lower(body), lower($8)) > 0) DESC, ts_rank(keywords, $7::tsquery) DESC, chunk.id
    ) AS position
    FROM app.document_chunks chunk JOIN visible ON visible.id = chunk.document_id
    WHERE keywords @@ $7::tsquery OR (length($8) = 1 AND strpos(lower(body), lower($8)) > 0)
    ORDER BY position LIMIT 30
  ),
  semantic AS (
    SELECT chunk.id, row_number() OVER (ORDER BY embedding <=> $10::vector, chunk.id) AS position
    FROM app.document_chunks chunk JOIN visible ON visible.id = chunk.document_id
    WHERE $10::vector IS NOT NULL AND embedding_model = $9::text
      AND vector_dims(embedding) = vector_dims($10::vector)
    ORDER BY position LIMIT 30
  )`

const sqliteVisible = `
  SELECT * FROM (
    SELECT id, title, source, code, published_at, created_at, revision, embedding_model,
      row_number() OVER (PARTITION BY series_key ORDER BY
        coalesce(published_at, date(created_at, '+8 hours')) DESC, revision DESC) AS version_rank
    FROM app.documents
    WHERE ($1 IS NULL OR code = $1)
      AND ($6 IS NULL OR code IS NULL OR code IN (SELECT value FROM json_each($6)))
      AND ($2 IS NULL OR published_at <= $2)
      AND (published_at IS NULL OR published_at <= date('now', '+8 hours'))
      AND ($5 IS NULL OR id IN (SELECT value FROM json_each($5)))
      AND (
        scope = 'personal'
        OR (scope = 'chat' AND $4 IS NULL AND scope_id = $3
            AND EXISTS (SELECT 1 FROM app.threads WHERE id = $3 AND deleted_at IS NULL))
        OR (scope = 'automation' AND scope_id = $4
            AND EXISTS (SELECT 1 FROM app.automations WHERE id = $4 AND ($3 IS NULL OR chat_id = $3)))
      )
  ) WHERE version_rank = 1`

async function nearestChunks(pool: Storage, filters: unknown[], model: string, vector: number[]) {
  const norm = Math.sqrt(vector.reduce((total,x)=>total+x*x,0))
  const best: {id:string;score:number}[] = []
  let after = 0
  for (;;) {
    const {rows} = await pool.query<{id:string;offset_id:number;embedding:Uint8Array}>(`
      WITH visible AS (${sqliteVisible})
      SELECT c.id,c.rowid AS offset_id,c.embedding FROM app.document_chunks c NOT INDEXED
      WHERE c.rowid>$8 AND c.document_id IN (SELECT id FROM visible WHERE embedding_model=$7)
      AND length(c.embedding)=$9 ORDER BY c.rowid LIMIT 512`,[...filters,model,after,vector.length*4])
    for (const row of rows) {
      after = row.offset_id
      const {buffer,byteOffset} = row.embedding
      const values = byteOffset % 4 === 0
        ? new Float32Array(buffer,byteOffset,vector.length)
        : new Float32Array(Uint8Array.from(row.embedding).buffer)
      let dot=0, length=0
      for (let i=0;i<vector.length;i++) {
        dot += vector[i]*values[i]
        length += values[i]*values[i]
      }
      const score = dot/(norm*Math.sqrt(length))
      if (Number.isFinite(score)) best.push({id:row.id,score})
    }
    best.sort((a,b)=>b.score-a.score || a.id.localeCompare(b.id))
    best.length = Math.min(30,best.length)
    if (rows.length < 512) return best.map(row=>row.id)
    await new Promise<void>(resolve=>setImmediate(resolve))
  }
}

const sqliteCandidates = `
  matches AS (
    SELECT chunk.id, instr(lower(chunk.body), lower($8)) > 0 AS exact, document_chunks_fts.rank AS relevance
    FROM app.document_chunks_fts JOIN app.document_chunks chunk ON chunk.rowid = document_chunks_fts.rowid
    WHERE document_chunks_fts MATCH $7 AND chunk.document_id IN (SELECT id FROM visible)
    UNION ALL
    SELECT chunk.id, 1, 0
    FROM app.document_chunks chunk JOIN visible ON visible.id = chunk.document_id
    WHERE length($8) = 1 AND instr(lower(chunk.body), lower($8)) > 0
  ),
  lexical AS (
    SELECT id, row_number() OVER (ORDER BY max(exact) DESC, min(relevance), id) AS position
    FROM matches GROUP BY id ORDER BY position LIMIT 30
  ),
  semantic AS (
    SELECT value AS id, key + 1 AS position FROM json_each($9)
  )`

function searchSql(visible: string, candidates: string) {
  return `
  WITH visible AS MATERIALIZED (${visible}),
  ${candidates},
  ranked AS (
    SELECT id, sum(1.0 / (60 + position)) AS score
    FROM (SELECT * FROM lexical UNION ALL SELECT * FROM semantic) candidates
    GROUP BY id
  )
  SELECT chunk.id, chunk.document_id, chunk.page, chunk.body AS text, visible.title, visible.source,
    visible.code, CAST(visible.published_at AS text) AS published_at, visible.created_at, visible.revision
  FROM ranked JOIN app.document_chunks chunk ON chunk.id = ranked.id
  JOIN visible ON visible.id = chunk.document_id
  WHERE trim(chunk.body) <> ''
  ORDER BY ranked.score DESC, visible.published_at DESC NULLS LAST, chunk.page, chunk.ordinal, chunk.id
  LIMIT 8`
}

interface SearchRow {
  id: string
  document_id: string
  page: number
  text: string
  title: string
  source: string
  code: string | null
  published_at: string | null
  created_at: Date | string
  revision: number
}

export async function searchKnowledge(
  pool: Storage, q: string, opts: z.infer<typeof searchOptions> = {},
): Promise<Evidence[]> {
  const query = validate(plainText.max(2000), q, '请提供 1 至 2000 个字符的检索内容')
  const options = validate(searchOptions, opts, '资料范围、证券代码或研究日期无效')
  if (options.document_ids?.length === 0) return []
  if (options.code && options.codes && !options.codes.includes(options.code)) return []
  const sqlite = pool.dialect === 'sqlite'
  const visible = sqlite ? sqliteVisible : postgresVisible
  const filters = [options.code, options.as_of, options.chat_id, options.automation_id, options.document_ids, options.codes]
    .map(value => value ?? null)
  const config = embeddingConfig()
  let vector: number[] | undefined
  if (config?.allowQuery) {
    const eligible = await pool.query(
      `WITH visible AS (${visible}) SELECT 1 FROM visible WHERE embedding_model = $7 LIMIT 1`,
      [...filters, config.key],
    )
    if (eligible.rowCount) vector = (await embeddings(config, [query]))?.[0]
  }
  const terms = keywords(query).slice(0, 128)
  if (!terms.length && !vector) return []
  const params = sqlite
    ? [terms.map(term => `"${term}"`).join(' OR ') || '""', query,
      vector && config ? await nearestChunks(pool, filters, config.key, vector) : []]
    : [terms.join(' | ') || null, query, config?.key ?? null, vector ? JSON.stringify(vector) : null]
  const result = await pool.query<SearchRow>(
    searchSql(visible, sqlite ? sqliteCandidates : postgresCandidates), [...filters, ...params],
  )
  return result.rows.map(row => ({
    id: row.id,
    document_id: row.document_id,
    title: row.title,
    source: row.source,
    url: /^https:\/\//i.test(row.source) && URL.canParse(row.source) ? row.source : undefined,
    code: row.code ?? undefined,
    page: row.page,
    text: row.text,
    version: `v${row.revision}`,
    published_at: row.published_at ?? undefined,
    as_of: options.as_of,
    fetched_at: new Date(row.created_at).toISOString(),
  }))
}
