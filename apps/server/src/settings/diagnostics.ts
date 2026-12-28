import type { Diagnostics, RunSummary } from '@stockllm/contracts'
import { storage } from '@stockllm/database'
import { market } from '../market.js'

function percentile(values:number[], p:number) {
  if (!values.length) return null
  const index = (values.length-1)*p
  const lo = Math.floor(index)
  return values[lo]+(values[Math.ceil(index)]-values[lo])*(index-lo)
}

export async function diagnostics(): Promise<Diagnostics> {
  const usage = "CAST(usage->>'input' AS bigint) + CAST(usage->>'output' AS bigint)"
  const [totals, recent, dataModule] = await Promise.all([
    storage.query<Pick<Diagnostics,'runs'|'failed'|'queued'|'tokens'|'last_error'>>(`
      SELECT CAST(count(*) AS int) AS runs,
        CAST(count(*) FILTER (WHERE status='failed') AS int) AS failed,
        CAST(count(*) FILTER (WHERE status='queued') AS int) AS queued,
        CAST(sum(${usage}) AS double precision) AS tokens,
        (SELECT error FROM app.runs WHERE error IS NOT NULL ORDER BY finished_at DESC LIMIT 1) AS last_error
      FROM app.runs`),
    storage.query<Pick<RunSummary,'origin'|'data_mode'|'tokens'> & {
      status:string; created_at:string; finished_at:string|null; decision:string|null; model:string|null
    }>(`SELECT CASE WHEN trial THEN 'trial' WHEN automation_id IS NOT NULL THEN 'automation'
        ELSE 'interactive' END AS origin, input->>'data_mode' AS data_mode, status,model,created_at,finished_at,decision,
        CAST(${usage} AS double precision) AS tokens FROM app.runs WHERE created_at >= $1
        ORDER BY data_mode DESC,origin`,[new Date(Date.now()-30*86400000).toISOString()]),
    market.query('health',{}).then(() => true, () => false),
  ])
  const groups = new Map<string,typeof recent.rows>()
  for (const row of recent.rows) {
    const key = row.origin+row.data_mode
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(row)
  }
  const summary = Array.from(groups.values(),rows=>{
    const times = rows.flatMap(r=>r.status==='complete' && !r.decision && r.finished_at
      ? [new Date(r.finished_at).getTime()-new Date(r.created_at).getTime()] : []).sort((a,b)=>a-b)
    const measured = rows.filter(r=>r.tokens!==null)
    return {origin:rows[0].origin,data_mode:rows[0].data_mode,runs:rows.length,
      failed:rows.filter(r=>r.status==='failed').length,samples:times.length,
      p50_ms:percentile(times,0.5),p95_ms:percentile(times,0.95),measured:measured.length,
      unreported:rows.filter(r=>r.model && r.tokens===null && !['queued','running'].includes(r.status)).length,
      tokens:measured.length ? measured.reduce((total,r)=>total+(r.tokens ?? 0),0) : null}
  })
  return {...totals.rows[0], database:true, data_module:dataModule, summary}
}
