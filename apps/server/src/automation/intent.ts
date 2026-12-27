import type { RunInput } from '@stockllm/contracts'
import { interval, unsupportedInterval } from './schedule.js'

const introduction = /^(?:(?:请你?|麻烦你?|我希望你?|帮我|给我|为我|帮忙|记得|以后|从今以后|之后)\s*)+/
const stop = /取消|暂停|停止|关闭|不要|不用|不必|无需|不想|别再|修改|更改|[?？]|吗|如何|怎么|怎样/
const question = /(?:多少|什么|哪些|几次|几步|多长|有何)[^，。！？]{0,8}$/
const subject = /^\s*(?:的|方法|逻辑|次数|频率|步骤|技巧|含义|区别|流程|时间|周期|原理)/
const setup = /^(?:创建|新建|设立|设置|开启|启用|安排)\s*(?:一个|个|一项|项)?\s*/
const action = /提醒|通知|检查|复盘|筛选|生成|跟踪|监控|推送|汇总|发送|播报|汇报|分析(?!师)|更新|扫描|整理|总结|回顾|回看|统计|比较|对比|跑一次|给我一份/

export function requestsAutomation(prompt: string) {
  const text = prompt.trim().replace(introduction,'')
  if (!text || stop.test(text)) return false
  const explicit = text.match(/^(?:(?:创建|新建|设置|安排|开启).{0,10}?|[把将].{1,24}?(?:设为|设置为|改为|转为))(?:自动化|自动任务|定时任务|周期任务|持续提醒)/)
  if (explicit) return !subject.test(text.slice(explicit[0].length)) && !question.test(text)
  const body = text.replace(setup,'')
  const start = (body.match(interval) ?? body.match(unsupportedInterval) ?? body.match(/定时|自动跟踪/))?.index
  if (start === undefined || (start > 0 && !/^(?:针对|对|为|给|从|把|将|用|在|\d{6})/.test(body))) return false
  const request = body.slice(start)
  const match = action.exec(request)
  if (!match || match.index > 24 || /[的别勿不。；;]/.test(request.slice(0,match.index))) return false
  const target = request.slice(match.index+match[0].length)
  if (subject.test(target)) return false
  if (/^(?:分析|统计|整理|总结|回顾)$/.test(match[0]) && (!target.trim() || /^从/.test(body))) return false
  return !question.test(text) || (/^(?:检查|提醒|通知)/.test(match[0]) && /^(?:有|是否)/.test(target))
}

export function requestPrompt(input: RunInput) {
  return input.source_run_id ? input.prompt.replace(/^针对“[\s\S]*?”的研究结果，/,'') : input.prompt
}

export function foregroundIntent(input: RunInput) {
  if (input.intent && input.intent !== 'chat') return input.intent
  const prompt = requestPrompt(input)
  if (/^(?:请你?|帮我)?(?:记住|保存偏好)/.test(prompt) && !/[?？]|吗$/.test(prompt)) return 'memory'
  return requestsAutomation(prompt) ? 'automation' : 'chat'
}
