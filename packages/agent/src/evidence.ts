export interface Reference {
  index: number
  id: string
  code?: string
  name?: string
  period?: string
  facts?: Map<string, string | null>
  amounts?: Set<string>
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const unitPattern = '万亿[元股]?|亿[元股]?|万[元股]?|元|股(?!价|票|本|东|份|权|息)|[%％]|个百分点|基点|倍'
const numberPattern = String.raw`[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`
const amount = new RegExp(String.raw`(?<![\d.])(${numberPattern})[ \t]*(${unitPattern})`, 'g')
const unknownValue = '（数值待核验）'
const unknownSource = '（引用待核验）'

function quantity(value: string | number, unit: string) {
  const number = typeof value === 'number' ? value : Number(value.replaceAll(',', '').replace('−', '-'))
  return `${number}${unit.replace('％', '%')}`
}

export function registerFacts(reference: Reference, row: Record<string, unknown>) {
  const amounts = reference.amounts ??= new Set()
  function add(value: unknown, unit: unknown, key?: string) {
    if (typeof value !== 'number' || !Number.isFinite(value) || typeof unit !== 'string' || !unit.trim() || /[\[\]{}\r\n]/.test(unit)) return
    const fact = `${value}${unit.trim()}`
    if (!key) {
      amounts.add(quantity(value, unit.trim()))
      return
    }
    const facts = reference.facts ??= new Map()
    const previous = facts.get(key)
    facts.set(key, previous === undefined || previous === fact ? fact : null)
  }
  if (record(row.values)) {
    const units = record(row.units) ? row.units : { price: '元', change_pct: '%' }
    for (const [key, value] of Object.entries(row.values)) add(value, units[key], key)
  }
  if (typeof row.text === 'string') {
    for (const [, value, unit] of row.text.matchAll(amount)) amounts.add(quantity(value, unit))
  }
  add(row.value, row.unit)
  const data = record(row.snapshot) ? row.snapshot : row
  if (Array.isArray(data.rows)) {
    for (const item of data.rows) {
      if (record(item) && (item.code === reference.code || (!item.code && Array.isArray(row.evidence_ids) && row.evidence_ids.length === 1))) {
        add(item.value, item.unit)
      }
    }
  }
  const bars = data.bars ?? data.points ?? [data.latest]
  if (Array.isArray(bars)) {
    for (const bar of bars) {
      if (!record(bar)) continue
      for (const key of ['open', 'close', 'high', 'low', 'amount']) add(bar[key], '元')
      add(bar.pctChg, '%')
      add(bar.peTTM, '倍')
    }
  }
}

const citation = /(?:\[([^\[\]\r\n]*)\]|【([^【】\r\n]*)】)(?:\(([^)\r\n]*)\))?/g
const explicit = /^(?:(?:证据(?:ID)?|引用|来源)(?=[\w：: ])|evidence(?=[：: ]))[：: ]*/i
const sourceLike = /^(?:\d+|[a-f\d]{16}|[a-f\d-]{36}|(?:ev|evidence|ref|source)(?:\d+|[-_:].*)|\w+[_:-]\d+)$/i
const placeholder = new RegExp(String.raw`\{\{[ \t]*([^{}\r\n]+?)\}\}(?:[ \t]*(?:${unitPattern}))?([ \t]*\[([\w.:-]+)\])?`, 'g')
const metric = /(?:利润|营收|现金流|收盘价?|股价|收益率?|负债率|涨跌?幅|跌幅|增长率|增速|利率|市盈率|\bROE\b)/i
const bareValue = new RegExp(String.raw`(${metric.source}[ \t]*[为是达:：=]?[ \t]*)${numberPattern}(?=[ \t]*(?:$|[\[【|]|,(?!\d)))`, 'gi')
const fields: Record<string, string> = {
  净利润:'net_profit', 经营现金流:'operating_cash_flow', 经营活动现金流量净额:'operating_cash_flow',
  净资产收益率:'roe', roe:'roe', 资产负债率:'debt_ratio', 负债率:'debt_ratio',
  利润增速:'profit_growth', 净利润增速:'profit_growth', 营收增速:'revenue_growth',
  涨跌幅:'change_pct', 股价:'price',
}
const fieldLabel = new RegExp(`(${Object.keys(fields).join('|')})[ \\t*_]*[为是达:：=]?[ \\t*_]*$`, 'i')

function statedField(before: string) {
  const label = before.match(fieldLabel)?.[1]
  return label && fields[label.toLowerCase()]
}

function cite(id: string) {
  return /^(?:[a-f\d]{16}|[a-f\d-]{36})$/i.test(id) ? `[${id}]` : `[${id}](#source-${id})`
}

export function normalizeAnswer(text: string, references: Map<string, Reference>, queried: boolean, prompt = '') {
  const indexed = [...references.values()]
  const financial = queried || references.size || metric.test(text) || /\d{6}/.test(text)
  const requested = new Set([...prompt.matchAll(amount)].map(([, value, unit]) => quantity(value, unit)))
  const names = new Map<string, string>()
  for (const { name, code } of indexed) if (code && name && name.length > 1) names.set(name, code)
  function resolve(key: string) {
    const direct = references.get(key)
    const ordinal = /^[1-9]\d*$/.test(key) ? indexed[Number(key) - 1] : undefined
    return direct && ordinal && direct !== ordinal ? undefined : direct ?? ordinal
  }

  function normalize(clause: string, inherited = '') {
    function matches(source: Reference, before: string) {
      const subject = before.slice(Math.max(before.lastIndexOf(']'), before.lastIndexOf('}')) + 1)
      const period = subject.match(/(?:19|20)\d\d-(?:03-31|06-30|09-30|12-31)(?![\d]|[ \t]*(?:披露|发布|公告|更新))/g)
      if (source.period && period?.length === 1 && source.period !== period[0]) return false
      if (!source.code) return true
      const codes = issuers(subject)
      const owners = codes.size ? codes : issuers(inherited)
      return !owners.size || (owners.size === 1 && owners.has(source.code))
    }
    const cited = new Set<Reference>()
    const linked = clause.replace(citation, (original, square, wide, link: string | undefined, offset: number) => {
      const label = (square ?? wide).trim()
      const key = label.replace(explicit, '').trim()
      const target = link?.startsWith('#source-') ? link.slice(8) : undefined
      if (key === label && !references.has(key) && (!sourceLike.test(key) || /^(?:\d{6}|(?:19|20)\d\d)$/.test(key))) {
        if (target === undefined) return original
        return unknownSource
      }
      const source = resolve(key)
      if (!source || !matches(source, clause.slice(0, offset)) || (target !== undefined && source.id !== target)) return unknownSource
      cited.add(source)
      return `[${source.id}]`
    })
    const checked = financial || linked !== clause ? linked.replace(amount, (original, value, unit, offset: number) => {
      const fact = quantity(value, unit)
      const adjacent = linked.slice(offset + original.length).match(/^[ \t*_~]*\[([\w.:-]+)\]/)?.[1]
      if (!adjacent && !cited.size && requested.has(fact) && /假设|阈值|目标|超过|高于|低于|大于|小于|至少|最多|条件|若|如果/.test(linked)) return original
      const source = adjacent ? references.get(adjacent) : cited.size === 1 ? [...cited][0] : undefined
      const field = statedField(linked.slice(0,offset))
      if (source && !matches(source,linked.slice(0,offset))) return unknownValue
      if (field && source?.facts?.size) return source.facts.get(field)?.replace('％','%') === fact ? original : unknownValue
      if (source?.amounts?.has(fact)) return original
      return source?.facts && [...source.facts.values()].some(item => item?.replace('％', '%') === fact) ? original : unknownValue
    }).replace(bareValue, `$1${unknownValue}`) : linked
    return checked.replace(placeholder, (original, token: string, suffix: string, attached: string, offset: number) => {
      const [key, field] = token.trim().split(/\s*\.\s*(?=[^.]*$)/)
      const source = resolve(key)
      if (!source && !sourceLike.test(key) && !/^\d/.test(token)) return original
      const before = checked.slice(0, offset)
      const label = statedField(before)
      const fact = source && (!label || field === label) && matches(source, before) && source.facts?.get(field)
      const extra = references.has(attached) ? (attached === source?.id ? '' : unknownSource) : suffix ?? ''
      return (fact ? `${fact} [${source.id}]` : unknownValue) + extra
    }).replace(/\[([\w.:-]+)\](?!\()/g, (original, id) => references.has(id) ? cite(id) : original)
  }

  function issuers(subject: string) {
    const codes = new Set(subject.match(/(?<![\w.])\d{6}(?![\w.]|[ \t]*(?:[万亿元%％]|股(?!价|票|本|东|份|权|息)))/g))
    for (const [name, code] of names) if (subject.includes(name)) codes.add(code)
    return codes
  }

  const content = financial ? text.replace(/`([^`\r\n]+)`/g, (raw, value) => /\d/.test(value) ? value : raw) : text
  const answer = content.replace(/[^。！？；;\r\n]+/g, sentence => {
    let owner = ''
    return sentence.replace(/[^，|]+/g, clause => {
      const checked = normalize(clause,owner)
      if (issuers(clause).size) owner = clause
      return checked
    })
  })
  return { text: answer, unverified: answer.includes(unknownValue) || answer.includes(unknownSource) }
}
