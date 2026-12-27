const clockPattern = /(?<!\d)(\d{1,3}|[零〇一二两三四五六七八九十]+)\s*(?:[:：]\s*(\d+)|(?:点|时)\s*(?:(半|一刻|三刻|\d{1,3}(?!\d)|[零〇一二两三四五六七八九十]+)\s*分?)?)/g
export const unsupportedInterval = /每(?:个|隔)?\s*(?:[一二两三四五六七八九十\d]+\s*)?个?(?:小时|分钟|月|季度|年(?!报))|每(?!1[天周])[二两三四五六七八九十\d]+(?:天|周)|隔(?:[一二两三四五六七八九十\d]+)?(?:天|周)/
export const interval = /每[天日晚]|每个?(?:交易日|周|星期)|每次(?:财报|公告)?披露/
const multipleDays = /(?:周|星期)\s*[一二三四五六日天1-7]\s*(?:至|到|[-~—、,，/]|以及|和|及|与|或)?\s*(?:每?(?:周|星期))?[一二三四五六日天1-7](?!\d|\s*[:：点时])/
const analysisRange = /(?:回看|分析|复盘|统计|比较|对比|查看|计算)\s*(?:从)?\s*\d{1,2}[:：]\d{2}\s*(?:至|到|[-~—])\s*\d{1,2}[:：]\d{2}/g

export function scheduleIssue(text: string) {
  const frequency = text.match(interval)
  if (unsupportedInterval.test(text.slice(0,frequency?.index))) return '暂不支持这个执行频率，请改用每天、每周或每个交易日。'
  const [,second] = text.replace(analysisRange,'').matchAll(clockPattern)
  if (multipleDays.test(text) || second) {
    return '请为每份草稿指定一个执行时间。每周任务只能选择一天，多个时间请分开创建。'
  }
  if (!parseSchedule(text)) return '请核对执行时间和星期，例如“每周五 17:00”。'
}

function clockNumber(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s)
  const digits = s.replaceAll('〇','零').replaceAll('两','二').replace(/[零一二三四五六七八九]/g,ch =>
    String('零一二三四五六七八九'.indexOf(ch)))
  if (/^0?\d$/.test(digits)) return Number(digits)
  const tens = digits.match(/^([1-9]?)十(\d?)$/)
  return tens ? Number(tens[1] || 1)*10 + Number(tens[2] || 0) : null
}

function fixHour(h: number, p?: string): number | null {
  if (p === '凌晨') return h === 12 || h <= 5 ? h % 12 : null
  if (p === '早上' || p === '早晨') return h >= 5 && h <= 11 ? h : null
  if (p === '上午') return h <= 12 ? h : null
  if (p === '中午') return (h >= 11 && h <= 14) || (h >= 1 && h <= 2) ? (h < 3 ? h + 12 : h) : null
  if (p === '下午') return h >= 1 && h <= 18 ? (h < 12 ? h + 12 : h) : null
  if (p === '傍晚') return h % 12 >= 5 && h % 12 <= 7 ? (h < 12 ? h + 12 : h) : null
  if (!p) return h
  if (h >= 13 && h <= 17) return null
  return h >= 6 && h <= 11 ? h + 12 : h === 12 ? 0 : h
}

export function parseSchedule(prompt: string): { time: string; weekday?: number } | null {
  prompt = prompt.replace(analysisRange,'')
  let weekday: number | undefined
  const week = prompt.match(/每个?(?:周|星期)\s*(?:([零〇一二两三四五六七八九日天])(?!\s*[:：点时候半刻])|(\d{1,2})(?!\d)(?!\s*[:：点时候半刻]))/)
  if (week) {
    const n = week[1] === '日' || week[1] === '天' ? 7 : clockNumber(week[1] ?? week[2] ?? '')
    if (n === null || n < 1 || n > 7) return null
    weekday = n
    prompt = prompt.replace(week[0],' ')
  }
  const [clock] = prompt.matchAll(clockPattern)
  if (!clock) return {time:'16:00',weekday}
  const rawHour = clockNumber(clock[1] ?? '')
  const m = clock[2] ?? clock[3]
  const minute = m === '半' ? 30 : m === '一刻' ? 15 : m === '三刻' ? 45 : m === undefined ? 0 : clockNumber(m)
  if (rawHour === null || rawHour > 23 || minute === null || minute > 59) return null
  const period = prompt.slice(0, clock.index).trimEnd().match(/(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜晚|夜间|晚间|晚)$/)?.[1]
  const hour = fixHour(rawHour, period)
  if (hour === null) return null
  return {time:`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,weekday}
}
