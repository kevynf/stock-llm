import { randomUUID } from 'node:crypto'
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
    await tx.lock(value.content,2)
    const duplicate = await tx.query('SELECT enabled FROM app.memories WHERE content=$1 AND id IS DISTINCT FROM $2 LIMIT 1',[value.content,id ?? null])
    if (duplicate.rows.length) throw problem(409,duplicate.rows[0].enabled
      ? '这条偏好已保存' : '这条偏好已停用，请在记忆管理中重新启用')
  }
  const mutation = id
    ? 'UPDATE app.memories SET content=coalesce($2,content),enabled=coalesce($3,enabled),updated_at=now() WHERE id=$1'
    : 'INSERT INTO app.memories(id,content,enabled) VALUES ($1,$2,$3)'
  const result = await tx.query<Memory>(mutation+' RETURNING id,content,enabled,updated_at',
    [id ?? randomUUID(),value.content ?? null,value.enabled ?? null])
  const saved = required(result.rows[0],'记忆不存在或已删除')
  return {...saved, enabled:Boolean(saved.enabled), updated_at:new Date(saved.updated_at).toISOString()}
}
