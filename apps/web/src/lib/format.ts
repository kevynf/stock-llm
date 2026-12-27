const usd = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', maximumFractionDigits: 8 })

export function formatCost(cost?: number) {
  if (cost == null || !Number.isFinite(cost)) return '未知'
  return cost > 0 && cost < 0.00000001 ? `< ${usd.format(0.00000001)}` : usd.format(cost)
}

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 })
const compact = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })

export function metricFormat(key: string, unit: string) {
  const scaled = unit === '元' && (key === 'net_profit' || key === 'operating_cash_flow')
  return {
    unit: scaled ? '亿元' : unit,
    format: (value: number | null | undefined) => formatMetric(value, unit, scaled),
  }
}

export function formatMetric(value: number | null | undefined, unit: string, scaled = false) {
  if (value == null || !Number.isFinite(value)) return '缺失'
  if (scaled || unit === '%' || unit === '亿元') {
    const display = scaled ? value / 100_000_000 : value
    if (display && Math.abs(display) < 0.005) return display > 0 ? '<0.005' : '>−0.005'
    return compact.format(display)
  }
  return value !== 0 && Math.abs(value) < 0.000001 ? value.toString() : number.format(value)
}
