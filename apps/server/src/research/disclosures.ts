import type { Result } from '@stockllm/stock-data'

export function disclosureBatch(code: string, items: Result<'disclosures'>['items'], seen?: ReadonlySet<string>) {
  const catalog = new Map(items.map(item => [`${code}-${item.version}`,item]))
  const ordered = [...catalog].sort(([,a],[,b]) => a.published_at.localeCompare(b.published_at) || a.version.localeCompare(b.version))
  const previous = seen ? [...seen].filter(key => key.startsWith(`${code}-`)) : []
  const initialized = !!seen && !seen.has(code) && !previous.length
  if (!seen || initialized) {
    return { initialized, snapshot:[code,...ordered.map(([key]) => key)], selected:initialized ? [] : ordered.slice(-8).reverse(), remaining:0 }
  }
  const fresh = ordered.filter(([key]) => !seen.has(key))
  const selected = fresh.slice(0,8)
  const missing = previous.filter(key => !catalog.has(key))
  const retained = catalog.size ? missing.slice(-128) : missing
  const current = ordered.filter(([key]) => seen.has(key)).map(([key]) => key)
  return { initialized, snapshot:[code,...retained,...current,...selected.map(([key]) => key)], selected, remaining:fresh.length-selected.length }
}
