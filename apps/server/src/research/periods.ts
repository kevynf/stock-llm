import type { Result } from '@stockllm/stock-data'

type Report = Result<'financials'>

export function releasedPeriods(report: Report, asOf: string) {
  const released = report.periods.filter(item => item.period <= asOf && item.published_at <= asOf &&
    (!item.updated_at || item.updated_at <= asOf)).sort((left,right) =>
      (left.updated_at ?? left.published_at).localeCompare(right.updated_at ?? right.published_at))
  return [...new Map(released.map(item => [item.period,item])).values()]
    .sort((left,right) => right.period.localeCompare(left.period))
}

export function latestCommon(reports: Report[]) {
  return reports[0]?.periods.find(item => reports.every(report =>
    report.periods.some(candidate => candidate.period === item.period)))?.period
}
