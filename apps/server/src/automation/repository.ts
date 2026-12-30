import type { Automation, AutomationSpec, Block } from '@stockllm/contracts'
import { decodeRow, storage, type AutomationRow, type Job, type Tx } from '@stockllm/database'

const currentRevision = `FROM app.automations a JOIN app.automation_revisions r
  ON r.automation_id=a.id AND r.revision=a.revision`

export async function getTask(id: string, tx?: Tx) {
  const { rows } = await (tx ?? storage).query<AutomationRow & { spec: AutomationSpec }>(
    `SELECT a.*, r.spec ${currentRevision} WHERE a.id=$1${tx?.forUpdate ?? ''}`, [id])
  if (!rows[0]) return
  const { spec, ...task } = decodeRow(rows[0])
  return { task, spec }
}

export async function permittedDocuments(tx: Tx, ids: string[], automationId?: string) {
  const placeholders = ids.map((_, i) => `$${i+2}`).join(',')
  const { rows } = await tx.query(`SELECT id FROM app.documents
    WHERE (scope='personal' OR (scope='automation' AND scope_id=$1))
    AND id IN (${placeholders})${tx.forShare}`, [automationId ?? null, ...ids])
  return rows.length === ids.length
}

export async function insertRevision(tx: Tx, id: string, revision: number, spec: AutomationSpec) {
  await tx.query('INSERT INTO app.automation_revisions (automation_id,revision,spec) VALUES ($1,$2,$3)',
    [id, revision, JSON.stringify(spec)])
}

export async function insertTask(tx: Tx, id: string, chatId: string, spec: AutomationSpec, next: string | null, cursor: string[]) {
  await tx.query('INSERT INTO app.threads (id,title,automation_id) VALUES ($1,$2,$3)', [chatId, spec.name, id])
  await tx.query(`INSERT INTO app.automations (id,chat_id,enabled,revision,next_run_at,cursor)
    VALUES ($1,$2,true,1,$3,$4)`, [id, chatId, next, JSON.stringify(cursor)])
  await insertRevision(tx,id,1,spec)
}

export async function decisionRun(tx: Tx, id: string) {
  const { rows } = await tx.query<Pick<Job,'status' | 'decision' | 'blocks' | 'chat_id'>>(
    `SELECT status,decision,blocks,chat_id FROM app.runs WHERE id=$1${tx.forUpdate}`, [id])
  return rows[0] && decodeRow(rows[0])
}

export async function trialRun(tx: Tx, id: string, chatId: string) {
  const { rows } = await tx.query<Pick<Job,'status' | 'disclosure_snapshot' | 'blocks'>>(
    'SELECT status,disclosure_snapshot,blocks FROM app.runs WHERE id=$1 AND chat_id=$2 AND trial=true', [id, chatId])
  return rows[0] && decodeRow(rows[0])
}

export async function saveProposal(tx: Tx, id: string, blocks: Block[], decision?: Job['decision']) {
  if (decision) {
    await tx.query(`UPDATE app.runs SET blocks=$2,status='complete',decision=$3,finished_at=now() WHERE id=$1`,
      [id, JSON.stringify(blocks), decision])
  } else {
    await tx.query('UPDATE app.runs SET blocks=$2 WHERE id=$1', [id, JSON.stringify(blocks)])
  }
}

type Summary = Pick<Automation,'id' | 'chat_id' | 'enabled' | 'revision' | 'next_run_at' | 'last_run_at' | 'last_status'>
  & { spec: AutomationSpec; blocks: Block[] | null }

export async function taskSummaries() {
  const { rows } = await storage.query<Summary>(`SELECT a.id,a.chat_id,a.enabled,a.revision,a.next_run_at,r.spec,
    latest.created_at AS last_run_at,latest.status AS last_status,latest.blocks
    ${currentRevision}
    LEFT JOIN app.runs latest ON latest.id=(
      SELECT j.id FROM app.runs j WHERE j.automation_id=a.id AND j.trial=false
      ORDER BY j.created_at DESC,j.id DESC LIMIT 1)
    ORDER BY a.created_at DESC`)
  return rows.map(row => decodeRow(row))
}

export async function updateTask(tx: Tx, task: AutomationRow, spec: AutomationSpec) {
  await insertRevision(tx,task.id,task.revision,spec)
  await tx.query(`UPDATE app.automations SET revision=$2,enabled=$3,next_run_at=$4,baseline=$5,cursor=$6 WHERE id=$1`,
    [task.id, task.revision, task.enabled, task.next_run_at, task.baseline, JSON.stringify(task.cursor)])
  await tx.query('UPDATE app.threads SET title=$2 WHERE id=$1', [task.chat_id, spec.name])
}

export async function cancelPending(tx: Tx, id: string) {
  const { rows } = await tx.query<{ id: string }>(`UPDATE app.runs
    SET status='cancelled',finished_at=now(),lease=null,expires_at=null
    WHERE automation_id=$1 AND status IN ('queued','running','waiting') RETURNING id`, [id])
  return rows
}

export async function deleteTask(tx: Tx, id: string) {
  const { rows } = await tx.query<{ chat_id: string }>('DELETE FROM app.automations WHERE id=$1 RETURNING chat_id', [id])
  if (rows[0]) await tx.query('UPDATE app.threads SET automation_id=null WHERE id=$1', [rows[0].chat_id])
  return rows[0]
}

export async function advanceSchedule(tx: Tx, id: string, next: string | null) {
  await tx.query('UPDATE app.automations SET next_run_at=$2 WHERE id=$1', [id, next])
}

export async function dueTasks() {
  const { rows } = await storage.query<{ id: string; revision: number; due: string; spec: AutomationSpec }>(
    `SELECT a.id,a.revision,a.next_run_at AS due,r.spec ${currentRevision}
     WHERE a.enabled=true AND a.next_run_at<=now() ORDER BY a.next_run_at LIMIT 20`)
  return rows.map(row => decodeRow(row))
}

export async function latestReview(id: string) {
  const review = storage.dialect === 'sqlite'
    ? `EXISTS (SELECT 1 FROM json_each(j.blocks) b WHERE json_extract(b.value,'$.type')='review')`
    : `j.blocks @> '[{"type":"review"}]'::jsonb`
  const { rows } = await storage.query<Pick<Job,'id' | 'blocks'>>(`SELECT j.id,j.blocks FROM app.runs j
    WHERE j.automation_id=$1 AND j.status='complete' AND j.trial=false AND ${review}
    ORDER BY j.finished_at DESC,j.id DESC LIMIT 1`, [id])
  return rows[0] && decodeRow(rows[0])
}

export async function unreadNotifications() {
  const { rows } = await storage.query(`SELECT n.run_id,j.chat_id,n.title,n.created_at
    FROM app.notifications n JOIN app.runs j ON j.id=n.run_id
    WHERE n.read_at IS NULL AND j.chat_id IN (SELECT id FROM app.threads WHERE deleted_at IS NULL)
    ORDER BY n.created_at DESC LIMIT 50`)
  return rows.map(row => decodeRow(row))
}

export async function markRead(id: string) {
  await storage.query('UPDATE app.notifications SET read_at=now() WHERE run_id=$1', [id])
}
