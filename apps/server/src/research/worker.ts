import { setTimeout as delay } from 'node:timers/promises'
import { schedule } from '../automation/service.js'
import { safeError } from '../support.js'
import { execute } from './executor.js'
import { activeRuns as active, claim, renew, finish, recover, runQueue, type Job } from './runs.js'

async function processJob(job: Job, controller: AbortController) {
  const timer = setInterval(async () => {
    try {
      if (!await renew(job)) controller.abort()
    } catch {
      controller.abort()
    }
  }, 15000)
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)])
    const outcome = await execute(job, signal).catch(error => ({ status: 'failed' as const, blocks: [], error: safeError(error) }))
    await finish(job, outcome)
  } finally {
    clearInterval(timer)
    if (active.get(job.id) === controller) active.delete(job.id)
  }
}

export function startWorker(desktop: boolean) {
  let busy = false
  let pending = false
  let stopped = false
  let scheduling = false
  const slots = Math.min(8, Math.max(1, Number(process.env.STOCKLLM_WORKERS) || 2))
  const work = async () => {
    if (stopped) return
    if (busy) {
      pending = true
      return
    }
    busy = true
    try {
      while (!stopped && active.size < slots) {
        const job = await claim()
        if (!job) break
        const controller = new AbortController()
        active.get(job.id)?.abort()
        active.set(job.id, controller)
        if (stopped) controller.abort()
        void processJob(job, controller)
          .catch(() => console.error('任务未能提交，等待租约恢复', job.id))
          .finally(work)
      }
    } catch {
      console.error('领取研究任务失败，稍后重试')
    } finally {
      busy = false
      if (pending) {
        pending = false
        void work()
      }
    }
  }
  const sweep = async () => {
    if (scheduling || stopped) return
    scheduling = true
    try {
      await recover()
      void work()
      if (!stopped) await schedule()
    } catch {
      console.error('计划任务暂时无法提交，下一轮重试')
    } finally {
      scheduling = false
    }
  }
  runQueue.on('ready', work)
  const poll = desktop ? undefined : setInterval(work, 2000)
  const clock = setInterval(sweep, 15000)
  void sweep()
  return async () => {
    stopped = true
    runQueue.off('ready', work)
    clearInterval(poll)
    clearInterval(clock)
    for (const controller of active.values()) controller.abort()
    const until = Date.now() + 7000
    while ((active.size || busy || scheduling) && Date.now() < until) await delay(100)
  }
}
