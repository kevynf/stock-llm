import { useEffect, useRef, useState } from 'react'

/**
 * Seconds elapsed since `active` became true, plus a coarse phase estimate.
 *
 * The research pipeline is dominated by network round trips whose duration the
 * client cannot know in advance, so the estimate is intentionally a range
 * rather than a precise countdown. It resets whenever the run stops.
 */
export function useElapsed(active: boolean): number {
  const [seconds, setSeconds] = useState(0)
  const startedRef = useRef<number | null>(null)

  useEffect(() => {
    if (!active) {
      startedRef.current = null
      setSeconds(0)
      return
    }
    startedRef.current = Date.now()
    setSeconds(0)
    const timer = window.setInterval(() => {
      if (startedRef.current === null) return
      setSeconds(Math.floor((Date.now() - startedRef.current) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [active])

  return seconds
}

export type DurationEstimate = {
  /** Human-readable expectation shown next to the progress bar. */
  label: string
  /** True once the run has clearly exceeded the expected window. */
  overdue: boolean
}

/**
 * Turn elapsed wall time into a concrete expectation.
 *
 * Reference points come from real runs: a cold pool touches the network for
 * roughly 24 instruments plus news and filings, while a warm pool is served
 * almost entirely from the structured cache.
 */
export function describeDuration({
  seconds,
  done,
  total,
  fromCache,
}: {
  seconds: number
  done: number
  total: number
  fromCache: boolean
}): DurationEstimate {
  if (total > 0 && done >= total) {
    return { label: `已完成，用时 ${formatDuration(seconds)}`, overdue: false }
  }
  if (total > 0) {
    const perItem = done > 0 ? seconds / done : 4
    const remaining = Math.max(total - done, 0)
    const estimate = Math.round(perItem * remaining)
    return {
      label: `已用 ${formatDuration(seconds)}，预计还需 ${formatDuration(Math.max(estimate, 2))}`,
      overdue: false,
    }
  }
  // Before any instrument is resolved we only know the phase, not the pace.
  if (seconds < 6) {
    return { label: '已用几秒，正在连接数据源', overdue: false }
  }
  if (fromCache) {
    return { label: `已用 ${formatDuration(seconds)}，通常几秒内完成`, overdue: seconds > 30 }
  }
  if (seconds < 30) {
    return { label: `已用 ${formatDuration(seconds)}，通常需要 20–60 秒`, overdue: false }
  }
  return {
    label: `已用 ${formatDuration(seconds)}，首次抓取较慢，通常需要 1–2 分钟`,
    overdue: seconds > 180,
  }
}

/** Format a duration in seconds the way the Chinese UI reads most naturally. */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`
}
