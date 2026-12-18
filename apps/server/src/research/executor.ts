import { and, eq, sql } from 'drizzle-orm'
import type { AutomationSpec, Block, Evidence, RunEvent, RunInput } from '@stockllm/contracts'
import { deleteSession, runAgent } from '@stockllm/agent'
import { database, pool, runs } from '@stockllm/database'
import { recallMemories, searchKnowledge } from '@stockllm/knowledge'
import { sessionKey } from '../chat/sessions.js'
import { applyReview, loadAutomation, previousReview } from '../automation/review.js'
import { draftFromRequest } from '../automation/service.js'
import { apiKey, approvedMcp, automationSpec, getPreferences } from '../config.js'
import { problem, safeError, shanghaiDate } from '../support.js'
import { marketForRun } from '../market.js'
import { widgetPresenter } from '../genui/presenter.js'
import { designTiles } from '../genui/planner.js'
import { Research } from './study.js'
import { appendEvent, mergeBlock, readRun, type Job, type Outcome } from './runs.js'
import { selectSnapshot } from './selection.js'

function evidenceIn(blocks: Block[], codes: string[]) {
  return blocks.flatMap(block => block.type === 'evidence' && !block.evidence.document_id &&
    (!codes.length || !block.evidence.code || codes.includes(block.evidence.code)) ? [block.evidence] : [])
}

function foregroundIntent(input: RunInput) {
  if (input.intent && input.intent !== 'chat') return input.intent
  if (/^(?:请|帮我)?(?:记住|保存偏好)/.test(input.prompt)) return 'memory'
  if (/(每天|每周|每个交易日|每次披露|定时|自动跟踪|创建自动化)/.test(input.prompt)) return 'automation'
  return 'chat'
}

export async function execute(job: Job, signal: AbortSignal): Promise<Outcome> {
  const input = job.input
  if (input.watchlist && !input.codes.length) throw problem(422,'本次计划执行时自选股为空或超过 20 家，未调用模型。请调整自选股。')
  const blocks: Block[] = []
  let writing = Promise.resolve()
  const emit = (event: Omit<RunEvent,'sequence'>) => {
    writing = writing.then(async () => {
      signal.throwIfAborted()
      await database.transaction(tx => appendEvent(tx,job.id,event,job.lease!))
      mergeBlock(blocks,event)
    })
    return writing
  }
  const add = (block: Block) => emit({type:'block',block})
  const stage = (text: string) => emit({type:'stage',text})
  const result: Outcome = { status:'complete', blocks }
  const automation = await loadAutomation(job)
  const disclosure = (automation?.spec.trigger ?? input.trigger) === 'disclosure'
  const seen = disclosure && automation && !job.trial ? new Set(automation.task.cursor) : undefined
  const unattended = Boolean(job.automation_id || job.trial)
  const intent = unattended ? 'chat' : foregroundIntent(input)
  const preferences = await getPreferences()
  const mcp = approvedMcp(input,preferences.mcp)
  const key = preferences.key_configured ? await apiKey(preferences.base_url) : ''
  const data = marketForRun(mcp)
  const direct = ['compare','research','screen'].includes(intent)
  const study = new Research(input,signal,async block => {
    if (direct || !key || unattended || block.type === 'evidence' || block.type === 'notice') await add(block)
  },seen,data)
  const presentWidget = widgetPresenter(study,data,add)
  const context: Record<string,unknown> = { mode:study.mode, as_of:study.asOf, trial:job.trial }
  let draft: Block | undefined
  const propose = (spec: AutomationSpec) => {
    if (unattended || draft) throw problem(409,'只能在交互对话中提出一次自动化草稿')
    draft = { type:'automation', draft:automationSpec.parse({
      ...spec, data_mode:input.data_mode, skill:input.skill, strategy:input.strategy,
      use_memory:input.use_memory, use_mcp:input.use_mcp, mcp_scope:input.mcp_scope, use_knowledge:input.use_knowledge,
      document_ids:input.document_ids, max_steps:input.max_steps, max_output_tokens:input.max_output_tokens,
    }) }
    return '自动化草稿尚待用户确认'
  }
  const remember = (content: string) => {
    if (unattended || draft || !content.trim() || content.length > 2000) throw problem(422,'本次不能创建偏好草稿')
    draft = {type:'memory', content:content.trim()}
    return '等待用户确认保存'
  }
  try {
    if (job.attempt > 1) await stage(`恢复第 ${job.attempt} 次执行，重新核对授权与来源`)
    if (input.catch_up_from && input.scheduled_at) {
      const first = shanghaiDate(new Date(input.catch_up_from))
      const latest = shanghaiDate(new Date(input.scheduled_at))
      await add({type:'notice',text:`已合并 ${first} 至 ${latest} 的到期计划，按 ${latest} 的数据范围执行一次。`})
    }
    if (input.data_mode === 'demo') await add({type:'notice', text:'本轮使用模拟数据，不能作为实际研究依据。'})
    if (input.widget && !unattended) {
      await stage('按看板磁贴的查询条件重新核对数据')
      await presentWidget(input.widget.spec,input.widget)
      context.selected_evidence = evidenceIn(blocks,input.codes)
      context.selected_data = blocks.filter(block => block.type === 'widget')
      if (!key && intent === 'chat') {
        await add({type:'notice',text:'已按看板条件重新查询并保存快照。连接模型后可继续分析。'})
        return result
      }
    }
    if (input.source_run_id) {
      const source = await readRun(input.source_run_id)
      const selected = selectSnapshot(source.blocks,input,study.asOf)
      context.selected_evidence = selected.evidence
      for (const item of selected.evidence) await study.cite(item)
      if (!selected.evidence.length) await add({type:'notice',text:'已选范围没有可沿用的历史凭据，将重新查证。'})
      if (selected.blocks.length) {
        context.selected_data = selected.blocks.map(block => block.type === 'table' ? {
          rows:block.rows.map(row => ({...row,units:Object.fromEntries(block.columns.map(column => [column.key,column.unit]))})),
        } : block)
        if (!key && intent === 'chat' && !input.use_knowledge) {
          await add({type:'notice',text:'当前未连接模型，以下是你在原研究中选中的数据。'})
          for (const block of selected.blocks) await add(block)
          return result
        }
      }
    }
    if (input.use_memory && key) {
      context.user_preferences = await recallMemories(pool, [input.prompt,...input.codes].join(' '))
    }
    const lookup = async (query: string, code?: string) => {
      if (!input.use_knowledge) throw problem(403,'本轮没有授权访问知识库')
      const results = await searchKnowledge(pool,query.slice(0,2000),{
        code, chat_id:job.trial && !job.automation_id ? undefined : job.chat_id,
        automation_id:job.automation_id ?? undefined, as_of:input.as_of,
        document_ids:input.document_ids,
      })
      const visible = results.filter(item => !item.code || !input.codes.length || input.codes.includes(item.code))
      for (const item of visible) await study.cite(item)
      return visible
    }
    if (disclosure) {
      await stage('核对披露版本')
      const items = []
      for (const code of input.codes) {
        const notices = await study.query({kind:'disclosures',code})
        items.push({code, notices})
      }
      const fresh = study.versions.filter(value => !automation?.task.cursor.includes(value))
      if (!job.trial && !fresh.length) {
        await add({type:'notice',reason:'no_disclosures',text:'本次没有新的公告版本。已跳过模型分析。'})
        return {...result, notify:false}
      }
      context.disclosures = items
      context.new_versions = fresh
    }
    const prior = automation ? await previousReview(automation) : undefined
    if (prior) context.previous = evidenceIn(prior.blocks,input.codes).slice(0,10)
    if (!direct && key) {
      await stage('核对本轮上下文并启动研究')
      if (job.attempt > 1) await deleteSession(sessionKey(job))
      result.model = preferences.model
      if (input.max_output_tokens !== undefined) {
        const [reserved] = await database.update(runs).set({model:preferences.model}).where(and(
          eq(runs.id,job.id),eq(runs.lease,job.lease!),eq(runs.status,'running'),sql`${runs.expires_at}>now()`,
        )).returning({id:runs.id})
        if (!reserved) throw problem(409,'任务已停止，未发起模型请求')
      }
      const response = await runAgent({
        model:preferences.model, baseUrl:preferences.base_url, apiKey:key, sessionKey:sessionKey(job),
        prompt:input.prompt, context:JSON.stringify({...context, intent, autonomous:unattended}),
        asOf:study.asOf, codes:input.codes, skill:input.skill,
        mcp,
        maxSteps:input.max_steps ?? 10, maxOutputTokens:input.max_output_tokens, signal, emit,
        onUsage:usage => { result.usage = usage },
        finance:query => study.query(query),presentWidget:unattended ? undefined : presentWidget,
        searchKnowledge:lookup, proposeAutomation:async spec => propose(spec), proposeMemory:async text => remember(text),
      })
      await writing
      result.model = response.model
      result.usage = response.usage
      result.blocks = blocks.filter(block => block.type !== 'text')
      if (response.text) result.blocks.push({type:'text',text:response.text})
    } else if (!direct && !unattended && intent === 'automation') {
      propose(draftFromRequest(input))
    } else if (!direct && !unattended && intent === 'memory') {
      remember(input.prompt.replace(/^(?:请|帮我)?(?:记住|保存偏好)[，,：:\s]*/,'') || input.prompt)
    } else if (!direct && !unattended && /磁贴|看板卡片/.test(input.prompt)) {
      const tiles = await designTiles(input.prompt,study.mode,signal,input.codes,data)
      for (const tile of tiles) {
        if (tile.spec.kind === 'watchlist' || tile.spec.kind === 'activity') {
          await add({type:'notice',text:'自选股与研究动态可直接从自由看板的预设中添加。'})
        } else {
          await presentWidget(tile.spec,tile)
        }
      }
    } else {
      let findings: Evidence[] = []
      if (input.use_knowledge) {
        await stage('在已授权资料中查找原文')
        findings = await lookup(input.prompt)
        if (!findings.length) await add({type:'notice',text:'所选资料与日期范围内没有找到匹配的段落。'})
      }
      if (intent === 'screen' || (unattended && input.strategy && !input.codes.length)) {
        await stage('执行准入、筛选与证据核对')
        await study.query({ kind:'screen' })
      } else if (input.codes.length) {
        await stage(`核对 ${input.codes.length} 家公司的财报与披露日`)
        await study.financials(input.codes)
        if (intent === 'research' || unattended) {
          for (const code of input.codes) {
            for (const kind of ['bars','disclosures'] as const) {
              try {
                await stage(`查阅 ${code} ${kind === 'bars' ? '历史行情' : '公告目录'}`)
                await study.query({kind, code})
              } catch (error) {
                signal.throwIfAborted()
                await add({type:'notice', text:safeError(error)})
              }
            }
          }
        }
      } else if (!findings.length && !input.use_knowledge) {
        if (unattended) throw problem(422,'自动化未指定研究对象且未配置模型，请设置研究范围或连接模型。')
        await add({type:'notice',text:'自由研究需要在设置中连接模型。也可以选择股票或上传资料，直接核对数据与原文。'})
      }
      if (!direct && (findings.length || input.codes.length)) await add({type:'notice',text:'当前未连接模型，仅展示已核对的数据与资料。'})
    }
    if (draft) {
      await add(draft)
      if (result.blocks !== blocks) result.blocks.push(draft)
      result.status = 'waiting'
    }
    if (automation && !job.trial && !study.partial && !draft) {
      applyReview(result,automation,prior,study.observations,study.versions)
    }
    if (study.partial) result.blocks.push({type:'notice',reason:'partial',text:'部分资料未能核实，本次不更新跟踪基线。'})
    return result
  } catch (error) {
    await writing.catch(()=>undefined)
    return {...result, status:'failed', blocks:blocks.filter(block=>block.type !== 'text'),
      error: signal.aborted ? '本次执行中断或超时，请重试。' : safeError(error)}
  }
}
