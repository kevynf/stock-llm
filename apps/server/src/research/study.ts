import type { Bar, Block, DataRow, Evidence, Mode, RunInput } from '@stockllm/contracts'
import type { AgentOptions } from '@stockllm/agent'
import { latestCommon, releasedPeriods, screeningSummary, displayMetric, type Result } from '@stockllm/stock-data'
import { digest, problem, shanghaiDate } from '../support.js'
import { symbol } from '../config.js'
import { market } from '../market.js'
import { disclosureBatch } from './disclosures.js'
import { barSummary } from './selection.js'

export const metricNames = {
  net_profit: '净利润', operating_cash_flow: '经营现金流', roe: '净资产收益率',
  debt_ratio: '资产负债率', profit_growth: '利润增速', revenue_growth: '营收增速',
}

type Emit = (block: Block) => Promise<void>
type FinanceQuery = Parameters<AgentOptions['finance']>[0]

function priceScale(bars:Bar[]) {
  let scale = 1
  while (Number.isSafeInteger(scale)) {
    if (bars.every(({open,high,low,close})=>[open,high,low,close].every(price=>
      Number.isSafeInteger(Math.round(price*scale)) && Math.round(price*scale)/scale === price))) return scale
    scale *= 10
  }
}

export class Research {
  private calls = new Map<string, Promise<unknown>>()
  private evidence = new Set<string>()
  private noticeVersions = new Map<string, Set<string>>()
  readonly asOf: string
  readonly mode: Mode
  readonly observations: string[] = []
  readonly versions: string[] = []
  readonly disclosureSnapshot: string[] = []
  readonly initializedCodes: string[] = []
  private readonly failed = new Set<string>()
  private incomplete = false

  get partial() {
    return this.incomplete || this.failed.size > 0
  }

  constructor(readonly input: RunInput, readonly signal: AbortSignal, readonly emit: Emit,
    private readonly seenDisclosures?: ReadonlySet<string>, private readonly data = market) {
    this.asOf = input.as_of || shanghaiDate()
    this.mode = input.data_mode
  }

  async cite(value: Omit<Evidence, 'id'> & {id?: string}) {
    const { fetched_at, as_of, ...stable } = value
    const id = value.id || digest(stable).slice(0, 16)
    if (!this.evidence.has(id)) {
      this.evidence.add(id)
      await this.emit({ type: 'evidence', evidence: { ...stable, as_of, id, fetched_at: fetched_at || new Date().toISOString() } })
    }
    return id
  }

  async financials(codes: string[]) {
    const rows: DataRow[] = []
    const units: Record<string,string> = {}
    const reports: Result<'financials'>[] = []
    for (const code of codes) {
      this.signal.throwIfAborted()
      const result = await this.data.query('financials', {code,as_of:this.asOf,data_mode:this.mode},this.signal)
      const periods = releasedPeriods(result,this.asOf)
      reports.push({...result,periods})
      if (!periods.length) {
        this.incomplete = true
        await this.emit({ type: 'notice', text: `${code} 截至 ${this.asOf} 无可核验的财报。` })
      }
    }
    const common = codes.length > 1 ? latestCommon(reports) : undefined
    if (codes.length > 1 && !common) {
      this.incomplete = true
      await this.emit({type:'notice',text:'所选公司没有共同可核验的报告期，下面仅列出各自披露的数据。'})
    }
    const facts = []
    for (const result of reports) {
      const {code,periods} = result
      const annual = periods.filter(item => item.period.endsWith('-12-31')).slice(0, 3)
      const selected = periods.filter(item => item === periods[0] || item.period === common || annual.includes(item))
      const disclosed = []
      for (const item of selected) {
        const values: DataRow['values'] = {}
        const lines = []
        const missing = []
        for (const [key, label] of Object.entries(metricNames)) {
          const unit = item.units[key]
          const amount = item.values[key] ?? null
          if (amount !== null) {
            if (!unit || (units[key] && units[key] !== unit)) throw problem(502, '财务数据缺少单位或单位不一致')
            units[key] = unit
          } else missing.push(label)
          values[key] = amount
          lines.push(`${label} ${amount === null ? '缺失' : `${amount}${unit}`}`)
        }
        if (missing.length && item.period === (common ?? periods[0].period)) {
          this.incomplete = true
          await this.emit({ type:'notice', text:`${code} 的 ${item.period} 财报缺少${missing.join('、')}。` })
        }
        const id = await this.cite({
          title: `${result.name} · ${item.period} 财报`, code, text: lines.join('，'), source: item.source,
          period: item.period, as_of: this.asOf, published_at: item.published_at, updated_at: item.updated_at, version: item.version,
        })
        rows.push({ code, name: result.name, period: item.period, values, evidence_ids: [id] })
        disclosed.push({...item,values,evidence_id:id})
      }
      facts.push({code,name:result.name,periods:disclosed})
    }
    if (rows.length) {
      const columns = Object.entries(metricNames).map(([key, label]) => ({ key, label, unit: units[key] || '' }))
      const title = common ? `财报比较 · 最近共同报告期 ${common}` : '最新披露与近三年年报'
      await this.emit({ type: 'table', title, columns, rows })
      this.observations.push(digest(rows.map(row => [row.code, row.period, row.values])))
    }
    return {common_period:common ?? null,companies:facts}
  }

  async bars(code: string, tradingDays?: number) {
    const from = new Date(this.asOf)
    from.setUTCDate(from.getUTCDate() - 365)
    const response = await this.data.query('bars', {
      code, as_of: this.asOf, start: from.toISOString().slice(0, 10), data_mode: this.mode,
    }, this.signal)
    const available = response.bars.filter(item => item.date <= this.asOf).sort((left,right) => left.date.localeCompare(right.date))
    const points: Bar[] = tradingDays ? available.slice(-tradingDays) : available
    const start = available.length-points.length
    const latest = points.at(-1)
    if (!latest) throw problem(404, '研究日之前没有可用行情')
    const gaps = response.missing_dates.filter(date=>date <= this.asOf)
    const missing = gaps.filter(date => !tradingDays || date >= points[0].date)
    if (missing.length || (tradingDays && points.length < tradingDays)) {
      this.incomplete = true
      await this.emit({type:'notice', text:`${code} 取得 ${points.length} 条日线，${missing.length ? '区间内缺少 ' + missing.length + ' 个交易日的行情' : '不足所需的 ' + tradingDays + ' 个交易日'}。`})
    }
    const history = available.slice(0,start)
    const id = await this.cite({
      code, source: response.source.source, title: `${code} · 日线`, as_of: latest.date,
      text: barSummary(points) + (history.length ? ' 窗口前可用行情：'+barSummary(history) : ''), fetched_at: response.source.fetched_at,
    })
    await this.emit({ type: 'metric', label: `${code} 收盘价`, value: latest.close, unit: '元', evidence_ids: [id] })
    await this.emit({ type: 'chart', title: `${code} · 历史行情`, code, points, evidence_ids: [id] })
    this.observations.push(digest([code, latest]))
    const scale = priceScale(available)
    const prices = available.map((bar,i)=>{
      const prev = available[i-1]
      const prevClose = prev && !gaps.some(date=>prev.date < date && date < bar.date) ? prev.close : null
      const ticks = scale ? {
        open:Math.round(bar.open*scale), high:Math.round(bar.high*scale),
        low:Math.round(bar.low*scale), close:Math.round(bar.close*scale),
        prevClose:prevClose === null ? null : Math.round(prevClose*scale),
      } : undefined
      return {...bar,prevClose,ticks}
    })
    return {
      code, evidence_id: id, bars:prices.slice(start), source:response.source.source,
      history:prices.slice(0,start), price_scale:scale, missing_dates:gaps,
      start: points[0].date, end: latest.date, count: points.length,
      values: { close: latest.close, price: latest.close }, units: { close: '元', price: '元' },
    }
  }

  async announcements(code: string) {
    const result = await this.data.query('disclosures', { code, data_mode: this.mode, as_of: this.asOf }, this.signal)
    const items = result.items.filter(item => item.published_at <= this.asOf && /^https?:\/\//.test(item.url))
    if (items.length !== result.items.length || items.some(item => !item.version.trim() || !item.title.trim())) {
      throw problem(502,'公告目录缺少版本、标题或有效链接，或超出截止日期')
    }
    const { initialized, snapshot, selected, remaining } = disclosureBatch(code,items,this.seenDisclosures)
    if (initialized) this.initializedCodes.push(code)
    if (this.input.trigger === 'disclosure') this.disclosureSnapshot.push(...snapshot)
    const results = []
    for (const [key,item] of selected) {
      const id = await this.cite({ ...item, code, as_of: this.asOf, text: '已核对披露目录，尚未读取正文。' })
      this.versions.push(key)
      const titleKey = JSON.stringify([code, item.title])
      const versions = this.noticeVersions.get(titleKey) ?? new Set<string>()
      versions.add(item.version)
      this.noticeVersions.set(titleKey, versions)
      results.push({ ...item, evidence_id: id })
    }
    if (remaining) {
      await this.emit({type:'notice', text:`${code} 本次核对 ${results.length} 条新公告，另有 ${remaining} 条留待下次检查。`})
    }
    this.observations.push(digest([code,selected.map(([key]) => key)]))
    return results
  }

  async screen(strategy: NonNullable<RunInput['strategy']>) {
    const { codes, watchlist } = this.input
    if (watchlist && !codes.length) throw problem(422,'自选股为空，无法筛选')
    const { candidates, excluded, provider, incomplete, coverage } = await this.data.query('selection', {
      data_mode: this.mode, as_of: this.asOf, strategy, codes,
    }, this.signal)
    if (provider.as_of > this.asOf || candidates.some(row => row.evidence.some(item => item.as_of > this.asOf))) {
      throw problem(502,'筛选结果包含研究日之后的数据')
    }
    const exclusions = excluded.flatMap(item => {
      if (!item || typeof item !== 'object' || !('code' in item) || typeof item.code !== 'string' ||
        !symbol.safeParse(item.code).success || !('reason' in item) || typeof item.reason !== 'string') return []
      return [{code:item.code,reason:item.reason}]
    }).sort((a,b) => a.code.localeCompare(b.code))
    const omitted = coverage?.omitted ?? []
    const pending = coverage?.pending ?? []
    const sample = new Set([...candidates,...exclusions].map(item => item.code).concat(omitted))
    if (sample.size !== candidates.length+exclusions.length+omitted.length || pending.some(code => !sample.has(code)) ||
      (codes.length && [...sample].some(code => !codes.includes(code)))) {
      throw problem(502,'筛选结果包含范围外或重复的证券')
    }
    const missing = codes.filter(code => !sample.has(code))
    const partial = !!incomplete || missing.length > 0 || pending.length > 0 || exclusions.length !== excluded.length ||
      (coverage ? coverage.unverified > 0 : !codes.length)
    if (partial) this.incomplete = true
    const scope = watchlist ? '自选股' : codes.length ? '指定股票' : coverage?.source ?? '供应商样本'
    const range = coverage?.method === 'stratified'
      ? `从${scope}返回的 ${coverage.population} 家中按板块分层、按代码稳定抽取 ${coverage.sampled} 家，仅在样本内排名。`
      : `${scope}共 ${sample.size} 家入样。`
    const counts = coverage
      ? `${range}规则排除 ${excluded.length-coverage.unverified} 家，无法核验 ${coverage.unverified} 家，入围 ${candidates.length+omitted.length} 家。`
      : `${scope}，供应商未提供完整的样本覆盖信息，返回 ${candidates.length} 家候选、${excluded.length} 条排除记录。`
    const reasons = new Map<string,string[]>()
    for (const {code,reason} of exclusions) {
      const group = reasons.get(reason) ?? []
      group.push(code)
      reasons.set(reason,group)
    }
    const detail = [...reasons].map(([reason,items]) => `${reason}（${items.join('、')}）`)
    if (missing.length) detail.push(`未返回结果（${missing.join('、')}）`)
    if (pending.length) detail.push(`当日日线尚缺，日线指标沿用上一交易日（${pending.join('、')}）`)
    if (omitted.length) detail.push(`仅展示前 ${candidates.length} 家，另有 ${omitted.length} 家入围未展示（${omitted.join('、')}）`)
    const label = { trend: '趋势动量', stability: '稳健表现', quality: '经营质量' }[strategy]
    const summary = label + ' · ' + counts + detail.join('。')
    await this.emit({type:'notice',text:summary})
    const {metrics,comparisons} = screeningSummary(candidates,strategy)
    const columns = [
      {key:'rank',label:'策略排名',unit:'名'}, {key:'price',label:'价格',unit:'元'},
      {key:'change_pct',label:'涨跌幅',unit:'%'}, {key:'passed',label:'通过',unit:'项'},
      {key:'concerns',label:'关注',unit:'项'}, ...metrics,
    ]
    const units = Object.fromEntries(columns.map(({key,unit}) => [key,unit]))
    const rows: DataRow[] = []
    for (const candidate of candidates) {
      const report = candidate.report
      if (candidate.trading_day > this.asOf || candidate.price_day > this.asOf) throw problem(502,'筛选行情超出截止日')
      if (report && (report.period > report.published_at || report.published_at > this.asOf ||
        (report.updated_at && (report.updated_at < report.published_at || report.updated_at > this.asOf)))) {
        throw problem(502,'筛选引用的财报披露时间不符合研究范围')
      }
      const id = await this.cite({
        code: candidate.code, source: provider.source, title: `${candidate.name} · ${label}筛选依据`,
        as_of: provider.as_of, fetched_at: provider.fetched_at,
        period:report?.period,published_at:report?.published_at,updated_at:report?.updated_at,version:report?.version,
        text: `已入围，策略排名 ${candidate.rank}/${candidates.length+omitted.length}，通过 ${candidate.passed}/${candidate.checks.length} 项。${candidate.comparison ?? ''}\n` +
          candidate.checks.map(item => `${item.label}（${item.state === 'pass' ? '通过' : item.state === 'fail' ? '未通过' : '关注'}）`).join('，') + '\n' +
          metrics.flatMap(({key,label,unit,order}) => {
            const rank = candidate.ranks[key]
            return rank ? [`${label} ${displayMetric(key,candidate.metrics[key])}${unit}（${order === 'asc' ? '升序' : '降序'}第${rank}）`] : []
          }).join('，') + '\n' +
          candidate.evidence.map(item => `${item.title} ${item.value}（${item.source} · ${item.as_of}）`).join('\n'),
      })
      const { price, change_pct, passed, concerns, rank } = candidate
      const values = Object.fromEntries(metrics.map(({key}) => [key,candidate.metrics[key]]))
      rows.push({ code: candidate.code, name: candidate.name, period: report?.period ?? '', as_of:provider.as_of,
        values: { rank, price, change_pct, passed, concerns, ...values }, evidence_ids: [id] })
    }
    const visible = strategy === 'quality' ? ['roe','cash_coverage','debt_ratio'] :
      strategy === 'trend' ? ['return_20d','volume_ratio_20d','max_drawdown_60d'] : ['max_drawdown_60d','volatility_60d']
    await this.emit({ type: 'table', title: `展示候选 ${rows.length} 家 · 样本内排除 ${excluded.length} 家`, rows,
      columns: columns.filter(column => !('order' in column) || visible.includes(column.key)) })
    this.observations.push(digest([strategy,coverage,exclusions,rows.map(row => [row.code,row.period,row.values])]))
    return {
      ranking: { population:candidates.length+omitted.length, ties:'并列名次，按原值排序',
        strategy_order:strategy === 'stability' ? '通过项降序、失败项升序，同交易日再按最大回撤和波动率升序' : '通过项降序、失败项升序',
        metrics, comparisons }, units,
      rows: rows.map((row, index) => {
        const {trading_day,price_day,checks,comparison} = candidates[index]
        const values = Object.fromEntries(Object.entries(row.values).map(([key,value]) =>
          [key,value == null ? null : displayMetric(key,value)]))
        return {...row,values,trading_day,price_day,admission:'入围',comparison,checks:Object.fromEntries(checks.map(check => [check.label,check.state]))}
      }),
      strategy, coverage, summary, excluded: exclusions, missing, incomplete: partial,
    }
  }

  async query({ kind, code, codes, query, page = 1, trading_days, strategy }: FinanceQuery): Promise<unknown> {
    this.signal.throwIfAborted()
    if (kind === 'disclosure-page' && code && query && !this.versions.includes(`${code}-${query}`)) {
      const versions = this.noticeVersions.get(JSON.stringify([code, query]))
      if (versions?.size === 1) query = [...versions][0]
    }
    if (kind === 'search') return this.data.query('search', { q: (query || code || '').slice(0, 40), data_mode: this.mode }, this.signal)
    const screening = this.input.strategy ?? strategy ?? 'quality'
    const key = kind === 'screen' ? `screen-${screening}` :
      kind === 'disclosure-page' ? `${kind}-${code}-${query}-${page}` :
      kind === 'bars' || kind === 'research' ? `${kind}-${code}-${trading_days ?? 'all'}` :
      kind === 'compare' ? `${kind}-${codes?.join(',')}` : `${kind}-${code || ''}`
    if (this.calls.has(key)) return this.calls.get(key)
    const invoke = async () => {
      if (kind === 'screen') return this.screen(screening)
      if (kind === 'compare') {
        if (!codes || codes.length < 2 || codes.length > 20 || new Set(codes).size !== codes.length ||
          codes.some(item => !symbol.safeParse(item).success || (this.input.codes.length && !this.input.codes.includes(item)))) {
          throw problem(422,'请选择本轮研究范围内的 2 至 20 家公司')
        }
        return this.financials(codes)
      }
      if (!code || !symbol.safeParse(code).success || (this.input.codes.length && !this.input.codes.includes(code))) {
        throw problem(422, '请使用本次研究范围内的六位证券代码')
      }
      if (kind === 'financials') return this.financials([code])
      if (kind === 'bars') return this.bars(code, trading_days)
      if (kind === 'disclosures') return this.announcements(code)
      if (kind === 'disclosure-page') {
        if (!query || !this.versions.includes(`${code}-${query}`)) throw problem(422,'请先查阅本次公告目录')
        const item = await this.data.query(kind, {
          code, data_mode:this.mode, as_of:this.asOf, version:query, page:String(page),
        },this.signal)
        if (item.version !== query || item.published_at > this.asOf || item.page !== page) throw problem(502,'原文超出研究范围')
        const id = await this.cite({...item,as_of:this.asOf})
        return {...item, evidence_id:id}
      }
      return {
        financials: await this.query({ kind: 'financials', code }),
        prices: await this.query({ kind: 'bars', code, trading_days }),
        disclosures: await this.query({ kind: 'disclosures', code }),
      }
    }
    const result = invoke().then(value => {
      this.failed.delete(key)
      return value
    }).catch(error => {
      this.failed.add(key)
      this.calls.delete(key)
      throw error
    })
    this.calls.set(key, result)
    return result
  }
}
