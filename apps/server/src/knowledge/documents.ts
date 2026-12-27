import { sql } from 'drizzle-orm'
import { database, pool } from '@stockllm/database'
import { deleteDocument } from '@stockllm/knowledge'
import { forgetContext } from '../chat/sessions.js'

export async function removeDocument(id: string) {
  await deleteDocument(pool, id)
  await forgetContext(['use_knowledge'])
  await database.transaction(async tx => {
    await tx.execute(sql`
      UPDATE app.runs SET blocks = coalesce((
        SELECT jsonb_agg(block ORDER BY ord) FROM jsonb_array_elements(blocks) WITH ORDINALITY AS parts(block,ord)
        WHERE block->'evidence'->>'document_id' IS DISTINCT FROM ${id}
      ), '[]'::jsonb) WHERE blocks @> ${JSON.stringify([{evidence:{document_id:id}}])}::jsonb`)
    await tx.execute(sql`UPDATE app.run_events SET payload=jsonb_build_object(
      'type','stage','sequence',sequence,'text','引用资料已撤回')
      WHERE payload->'block'->'evidence'->>'document_id'=${id}`)
  })
}

export async function deleteScoped(scope: 'chat' | 'automation', id: string) {
  const documents = await pool.query<{id: string}>('SELECT id FROM app.documents WHERE scope=$1 AND scope_id=$2', [scope, id])
  for (const item of documents.rows) await removeDocument(item.id)
}
