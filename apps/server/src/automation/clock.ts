import type { AutomationSpec, Mode } from '@stockllm/contracts'
import { market } from '../market.js'
import { shanghaiDate } from '../support.js'

const day = 86_400_000

export function sameSchedule(before: AutomationSpec, after: AutomationSpec) {
  if (before.trigger !== after.trigger) return false
  if (after.trigger === 'manual') return true
  if (after.trigger === 'weekly' && (before.weekday ?? 1) !== (after.weekday ?? 1)) return false
  return before.time === after.time
}

export function nextTime(spec: AutomationSpec, from = new Date()) {
  if (spec.trigger === 'manual') return null
  const next = new Date(`${shanghaiDate(from)}T${spec.time}:00+08:00`)
  if (next <= from) next.setUTCDate(next.getUTCDate() + 1)
  if (spec.trigger === 'weekly') {
    const weekday = new Date(shanghaiDate(next)).getUTCDay() || 7
    next.setUTCDate(next.getUTCDate() + ((spec.weekday ?? 1) - weekday + 7) % 7)
  }
  return next.toISOString()
}

export interface ScheduleWindow {
  first: string
  latest: string | null
  next: string | null
}

export function scheduleWindow(now: Date) {
  const calendar = new Map<string, Promise<boolean>>()
  function isTrading(date: string, mode: Mode) {
    const key = `${mode}/${date}`
    let request = calendar.get(key)
    if (!request) {
      request = market.query('calendar',{date,data_mode:mode},AbortSignal.timeout(15000)).then(result => result.trading)
      calendar.set(key,request)
    }
    return request
  }
  return async (spec: AutomationSpec, first: string): Promise<ScheduleWindow> => {
    const next = nextTime(spec,now)
    const start = Date.parse(first)
    const interval = spec.trigger === 'weekly' ? 7 * day : day
    if (next) {
      for (let instant = Date.parse(next) - interval; instant >= start; instant -= interval) {
        const latest = new Date(instant)
        if (spec.trigger !== 'trading_day' || await isTrading(shanghaiDate(latest),spec.data_mode)) {
          return {first,latest:latest.toISOString(),next}
        }
      }
    }
    return {first,latest:null,next}
  }
}
