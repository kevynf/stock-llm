export interface Reference {
  index: number
  id: string
  code?: string
  period?: string
  facts?: Map<string, { value: number | string; unit: string } | null>
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function registerFacts(reference: Reference, row: Record<string, unknown>) {
  if (!record(row.values)) return
  const units = record(row.units) ? row.units : { price: '元', change_pct: '%' }
  for (const [field, value] of Object.entries(row.values)) {
    const unit = units[field]
    if (typeof value !== 'number' || !Number.isFinite(value) || typeof unit !== 'string' ||
      !unit.trim() || /[\[\]{}\r\n]/.test(unit)) continue
    const facts = reference.facts ??= new Map()
    const fact = { value, unit: unit.trim() }
    const previous = facts.get(field)
    facts.set(field, previous === undefined || (previous?.value === value && previous.unit === fact.unit) ? fact : null)
  }
}

export function describeReference(reference: Reference) {
  const { id, index, code, period } = reference
  const fields = Array.from(reference.facts ?? []).flatMap(([key, fact]) => fact ? [`{{${index}.${key}}}`] : [])
  return { index, id, code, period, fields: fields.length ? fields : undefined }
}

export function registerCalculation(reference: Reference, result: unknown) {
  const facts: NonNullable<Reference['facts']> = new Map()
  function collect(row: Record<string, unknown>, prefix = '') {
    for (const [field, value] of Object.entries(row)) {
      if (!field || field.trim() !== field || /[{}\[\]\r\n]/.test(field)) continue
      const key = prefix + field
      if (!prefix && record(value)) {
        collect(value, key + '.')
        continue
      }
      if (Array.isArray(value) && value.every(record)) {
        value.forEach((item, i) => collect(item, `${key}.${i + 1}.`))
        continue
      }
      if (facts.has(key)) facts.set(key, null)
      else if (typeof value === 'number' && Number.isFinite(value)) facts.set(key, {value,unit:''})
      else if (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)[%％]$/.test(value))
        facts.set(key, {value:value.slice(0,-1),unit:'%'})
    }
  }
  if (Array.isArray(result)) result.forEach((row, i) => { if (record(row)) collect(row, `${i + 1}.`) })
  else collect(record(result) ? result : {value:result})
  reference.facts = facts
}

const sourceId = /^(?:[a-f\d]{16}|[a-f\d-]{36})$/i
const citation = /(?:\[([^\[\]\r\n]*)\]|【([^【】\r\n]*)】)(?:\(([^)\r\n]*)\))?/g
const explicit = /^(?:证据(?:编号|ID)?|引用|来源|evidence)[：: ]*/i
const placeholder = /\{\{[ \t]*([\w:-]+)[ \t]*\.[ \t]*([^{}\r\n]+?)\}\}([ \t]*(?:亿元|万元|[%％元股倍项名]))?/g

export function normalizeAnswer(text: string, references: Map<string, Reference>) {
  const indexed = new Map([...references.values()].map(source => [String(source.index), source]))
  let unverified = false
  function resolve(key: string) {
    const direct = references.get(key)
    const ordinal = indexed.get(key)
    return direct && ordinal && direct !== ordinal ? undefined : direct ?? ordinal
  }
  function unavailable() {
    unverified = true
    return '（来源不可用）'
  }
  function cite(source: Reference) {
    const token = '[' + source.id + ']'
    return sourceId.test(source.id) ? token : token + '(#source-' + source.id + ')'
  }

  const answer = text
    .replace(/证据(?:编号|ID)[：: \t]*([a-f\d]{16}|[a-f\d-]{36})(?![\w-])/gi, '[$1]')
    .replace(citation, (raw, square, wide, link: string | undefined) => {
      const label = (square ?? wide).trim()
      const key = label.replace(explicit, '').trim()
      const target = link?.startsWith('#source-') ? link.slice(8) : undefined
      const source = resolve(key)
      if (!source) {
        if (target !== undefined || sourceId.test(key) || (/^\d+$/.test(key) &&
          (key !== label || !/^(?:\d{6}|(?:19|20)\d\d)$/.test(key)))) return unavailable()
        return raw
      }
      if (target !== undefined && target !== source.id) return unavailable()
      return cite(source)
    })
    .replace(placeholder, (raw, key, field, suffix: string | undefined) => {
      const source = resolve(key)
      if (!source && !sourceId.test(key) && !/^\d+$/.test(key)) return raw
      const fact = source?.facts?.get(field.trim())
      if (!source || !fact) return unavailable()
      const extra = suffix && fact.unit !== suffix.trim().replace('％', '%') ? suffix : ''
      return String(fact.value) + fact.unit + extra + ' ' + cite(source)
    })
  return { text: answer, unverified }
}
