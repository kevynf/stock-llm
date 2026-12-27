import type { Pool } from 'pg'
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

const visible = `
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
          AND EXISTS (SELECT 1 FROM app.threads WHERE id = $3))
      OR (scope = 'automation' AND scope_id = $4
          AND EXISTS (SELECT 1 FROM app.automations WHERE id = $4 AND ($3 IS NULL OR chat_id = $3)))
    )
  ORDER BY series_key, coalesce(published_at, (created_at AT TIME ZONE 'Asia/Shanghai')::date) DESC, revision DESC`

const searchSql = `
  WITH visible AS MATERIALIZED (${visible}),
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
  ),
  ranked AS (
    SELECT id, sum(1.0 / (60 + position)) AS score
    FROM (SELECT * FROM lexical UNION ALL SELECT * FROM semantic) candidates
    GROUP BY id
  )
  SELECT chunk.id, chunk.document_id, chunk.page, chunk.body AS text, visible.title, visible.source,
    visible.code, visible.published_at::text, visible.created_at, visible.revision
  FROM ranked JOIN app.document_chunks chunk ON chunk.id = ranked.id
  JOIN visible ON visible.id = chunk.document_id
  WHERE btrim(chunk.body) <> ''
  ORDER BY ranked.score DESC, visible.published_at DESC NULLS LAST, chunk.page, chunk.ordinal, chunk.id
  LIMIT 8`

interface SearchRow {
  id: string
  document_id: string
  page: number
  text: string
  title: string
  source: string
  code: string | null
  published_at: string | null
  created_at: Date
  revision: number
}

export async function searchKnowledge(
  pool: Pool, q: string, opts: z.infer<typeof searchOptions> = {},
): Promise<Evidence[]> {
  const query = validate(plainText.max(2000), q, '请提供 1 至 2000 个字符的检索内容')
  const options = validate(searchOptions, opts, '资料范围、证券代码或研究日期无效')
  if (options.document_ids?.length === 0) return []
  if (options.code && options.codes && !options.codes.includes(options.code)) return []
  const filters = [options.code, options.as_of, options.chat_id, options.automation_id, options.document_ids, options.codes]
  const config = embeddingConfig()
  let vector: string | undefined
  if (config?.allowQuery) {
    const eligible = await pool.query(
      `WITH visible AS (${visible}) SELECT 1 FROM visible WHERE embedding_model = $7 LIMIT 1`,
      [...filters, config.key],
    )
    if (eligible.rowCount) vector = (await embeddings(config, [query]))?.[0]
  }
  const terms = keywords(query).slice(0, 128).join(' | ')
  if (!terms && !vector) return []
  const result = await pool.query<SearchRow>(searchSql, [...filters, terms || null, query, config?.key, vector])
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
    fetched_at: row.created_at.toISOString(),
  }))
}
