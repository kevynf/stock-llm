import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Memory } from '@stockllm/contracts'
import type { Tx } from '@stockllm/database'
import { problem, query, required } from '../support.js'

const content = query.max(2000).refine(value => !value.includes('\0'))
const create = z.object({content})
const edit = z.object({content:content.optional(), enabled:z.boolean().optional()})
  .refine(value => value.content !== undefined || value.enabled !== undefined)

export async function writeMemory(tx: Tx, body: unknown, id?: string): Promise<Memory> {
  const value = id ? edit.parse(body) : { ...create.parse(body), enabled:true }
  if (value.content) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${value.content}, 2))`)
    const duplicate = await tx.execute(sql`
      SELECT enabled FROM app.memories WHERE content=${value.content} AND id IS DISTINCT FROM ${id ?? null} LIMIT 1`)
    if (duplicate.rows.length) throw problem(409,duplicate.rows[0].enabled
      ? '这条偏好已保存' : '这条偏好已停用，请在记忆管理中重新启用')
  }
  const mutation = id ? sql`
    UPDATE app.memories SET content=coalesce(${value.content ?? null}, content),
      enabled=coalesce(${value.enabled ?? null}, enabled), updated_at=now() WHERE id=${id}`
    : sql`INSERT INTO app.memories (id, content) VALUES (${randomUUID()}, ${value.content})`
  const result = await tx.execute<{id:string;content:string;enabled:boolean;updated_at:string}>(sql`
    ${mutation} RETURNING id, content, enabled, updated_at`)
  const saved = required(result.rows[0],'记忆不存在或已删除')
  return {...saved, updated_at:new Date(saved.updated_at).toISOString()}
}
