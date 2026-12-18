import type { Diagnostics, RunSummary } from '@stockllm/contracts'
import { pool } from '@stockllm/database'
import { market } from '../market.js'

const usageTotal = `sum((usage->>'input')::bigint + (usage->>'output')::bigint)::float8`

export async function diagnostics(): Promise<Diagnostics> {
  const [totals, summary, dataModule] = await Promise.all([
    pool.query(`SELECT count(*)::int AS runs,
      count(*) FILTER (WHERE status='failed')::int AS failed,
      count(*) FILTER (WHERE status='queued')::int AS queued,
      ${usageTotal} AS tokens,
      (SELECT error FROM app.runs WHERE error IS NOT NULL ORDER BY finished_at DESC LIMIT 1) AS last_error
      FROM app.runs`),
    pool.query<RunSummary>(`
      WITH recent AS (
        SELECT CASE WHEN trial THEN 'trial' WHEN automation_id IS NOT NULL THEN 'automation'
                    ELSE 'interactive' END AS origin,
          input->>'data_mode' AS data_mode, status, model, usage,
          CASE WHEN status='complete' AND decision IS NULL
               THEN extract(epoch FROM finished_at-created_at) * 1000 END AS duration_ms
        FROM app.runs WHERE created_at >= now() - interval '30 days'
      )
      SELECT origin, data_mode, count(*)::int AS runs,
        count(*) FILTER (WHERE status='failed')::int AS failed,
        count(duration_ms)::int AS samples,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS p50_ms,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms,
        count(usage)::int AS measured,
        count(*) FILTER (WHERE model IS NOT NULL AND usage IS NULL AND status IN ('complete','failed','cancelled','waiting'))::int AS unreported,
        ${usageTotal} AS tokens
      FROM recent GROUP BY origin, data_mode ORDER BY data_mode DESC, origin`),
    market.query('health',{}).then(() => true, () => false),
  ])
  return {...totals.rows[0], database:true, data_module:dataModule, summary:summary.rows}
}
