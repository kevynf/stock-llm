import type { Result } from './contracts.js'

type Report = Result<'financials'>

export function releasedPeriods(report: Report, asOf: string) {
  const latest = new Map<string,Report['periods'][number]>()
  for (const item of report.periods) {
    const effective = item.updated_at ?? item.published_at
    if (effective > asOf) continue
    const prior = latest.get(item.period)
    if (!prior || effective > (prior.updated_at ?? prior.published_at) ||
      (effective === (prior.updated_at ?? prior.published_at) && item.published_at > prior.published_at)) {
      latest.set(item.period,item)
    }
  }
  return [...latest.values()].sort((left,right) => right.period.localeCompare(left.period))
}

export function latestCommon(reports: Report[]) {
  return reports[0]?.periods.find(item => reports.every(report =>
    report.periods.some(candidate => candidate.period === item.period)))?.period
}
