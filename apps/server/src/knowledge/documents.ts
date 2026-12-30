import { storage } from '@stockllm/database'
import { deleteDocument } from '@stockllm/knowledge'
import { forgetContext } from '../chat/sessions.js'

export async function removeDocument(id: string, purgeChat=false) {
  await deleteDocument(storage, id)
  if (!purgeChat) await forgetContext(['use_knowledge'])
  await storage.transaction(async tx => {
    if (tx.dialect === 'sqlite') {
      await tx.query(`UPDATE app.runs SET blocks=(SELECT json_group_array(json(value) ORDER BY key)
        FROM json_each(blocks) WHERE json_extract(value,'$.evidence.document_id') IS NOT $1)
        WHERE EXISTS (SELECT 1 FROM json_each(blocks) WHERE json_extract(value,'$.evidence.document_id')=$1)`,[id])
      await tx.query(`UPDATE app.run_events SET payload=json_object('type','stage','sequence',sequence,'text','引用资料已撤回')
        WHERE json_extract(payload,'$.block.evidence.document_id')=$1`,[id])
      return
    }
    await tx.query(`
      UPDATE app.runs SET blocks = coalesce((
        SELECT jsonb_agg(block ORDER BY ord) FROM jsonb_array_elements(blocks) WITH ORDINALITY AS parts(block,ord)
        WHERE block->'evidence'->>'document_id' IS DISTINCT FROM $1
      ), '[]'::jsonb) WHERE blocks @> $2::jsonb`,[id,JSON.stringify([{evidence:{document_id:id}}])])
    await tx.query(`UPDATE app.run_events SET payload=jsonb_build_object(
      'type','stage','sequence',sequence,'text','引用资料已撤回')
      WHERE payload->'block'->'evidence'->>'document_id'=$1`,[id])
  })
}

export async function deleteScoped(scope: 'chat' | 'automation', id: string) {
  const documents = await storage.query<{id: string}>('SELECT id FROM app.documents WHERE scope=$1 AND scope_id=$2', [scope, id])
  for (const item of documents.rows) await removeDocument(item.id,scope==='chat')
}
