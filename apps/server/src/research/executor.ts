import type { AutomationSpec, Block, CalculationOutput, Evidence, RunEvent } from '@stockllm/contracts'
import { deleteSession, runAgent } from '@stockllm/agent'
import { storage } from '@stockllm/database'
import { recallMemories, searchKnowledge } from '@stockllm/knowledge'
import { sessionKey } from '../chat/sessions.js'
import { applyReview, loadAutomation, previousReview } from '../automation/review.js'
import { draftFromRequest } from '../automation/service.js'
import { foregroundIntent, requestPrompt } from '../automation/intent.js'
import { apiKey, approvedMcp, getPreferences } from '../config.js'
import { problem, safeError, shanghaiDate } from '../support.js'
import { marketForRun } from '../market.js'
import { widgetPresenter } from '../genui/presenter.js'
import { designTiles } from '../genui/planner.js'
import { Research } from './study.js'
import { appendEvent, mergeBlock, readRun, type Job, type Outcome } from './runs.js'
import { selectSnapshot, visibleAsOf } from './selection.js'
import { runWorkspace } from '../workspace/runtime.js'
import { calculationSource, calculationTable } from '../workspace/table.js'
import { scratch, workspace as fileStore } from '../workspace/files.js'

function evidenceIn(blocks: Block[], codes: string[]) {
  return blocks.flatMap(block => block.type === 'evidence' && !block.evidence.document_id &&
    (!codes.length || !block.evidence.code || codes.includes(block.evidence.code)) ? [block.evidence] : [])
}

export async function execute(job: Job, signal: AbortSignal): Promise<Outcome> {
  const input = job.input
  let temporary:Awaited<ReturnType<typeof scratch>> | undefined
  if (input.watchlist && !input.codes.length) throw problem(422,'本次计划执行时自选股为空或超过 20 家，未调用模型。请调整自选股。')
  const blocks: Block[] = []
  let writing = Promise.resolve()
  const emit = (event: Omit<RunEvent,'sequence'>) => {
    writing = writing.then(async () => {
      signal.throwIfAborted()
      await storage.transaction(tx => appendEvent(tx,job.id,event,job.lease!))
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
  const incompleteWidget = () => blocks.some(block => block.type === 'widget' && block.snapshot.warning)
  const context: Record<string,unknown> = {
    as_of:study.asOf, trial:job.trial, strategy:input.strategy, watchlist:input.watchlist,
  }
  let draft: Block | undefined
  let warning: string | undefined
  const propose = (spec?: AutomationSpec) => {
    if (unattended || draft || intent !== 'automation') throw problem(409,'请明确提出创建自动化的要求，再生成草稿')
    draft = { type:'automation', draft:draftFromRequest(input,spec) }
    return '自动化草稿尚待用户确认'
  }
  const remember = (content: string) => {
    if (unattended || draft || intent !== 'memory' || !content.trim() || content.length > 2000) throw problem(422,'本次不能创建偏好草稿')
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
    if (input.data_mode !== 'live') throw new Error('数据来源已停用，请重新创建研究。')
    if (input.widget && !unattended) {
      await stage('按看板磁贴的查询条件重新核对数据')
      await presentWidget(input.widget.spec,input.widget)
      context.selected_evidence = evidenceIn(blocks,input.codes)
      context.selected_data = blocks.filter(block => block.type === 'widget')
      if (!key && intent === 'chat') {
        await add({type:'notice',reason:incompleteWidget() ? 'partial' : undefined,
          text:'已按看板条件重新查询并保存快照。连接模型后可继续分析。'})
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
      context.user_preferences = await recallMemories(storage, [input.prompt,...input.codes].join(' '))
    }
    const lookup = async (query: string, code?: string) => {
      if (!input.use_knowledge) throw problem(403,'本轮没有授权访问知识库')
      if (code && input.codes.length && !input.codes.includes(code)) throw problem(422,'查询的证券超出本轮研究范围')
      const results = await searchKnowledge(storage,query.slice(0,2000),{
        code, codes:input.codes.length ? input.codes : undefined, chat_id:job.trial && !job.automation_id ? undefined : job.chat_id,
        automation_id:job.automation_id ?? undefined, as_of:input.as_of,
        document_ids:input.document_ids,
      })
      for (const item of results) await study.cite(item)
      return results
    }
    if (disclosure) {
      await stage('核对披露版本')
      const items = []
      for (const code of input.codes) {
        const notices = await study.query({kind:'disclosures',code})
        items.push({code, notices})
      }
      result.disclosureSnapshot = study.disclosureSnapshot
      if (job.trial) {
        const count = study.disclosureSnapshot.length - input.codes.length
        const message = job.automation_id ? '本次试跑不会改变正式跟踪进度。'
          : '确认创建后仅跟踪此目录快照之后出现的新版本。'
        await add({type:'notice',text:`试跑已核对 ${input.codes.length} 家公司的 ${count} 个公告版本，每家公司最多展示最近 8 条。${message}`})
      }
      if (study.initializedCodes.length) {
        await add({type:'notice',text:`首次跟踪 ${study.initializedCodes.join('、')}，已将当前目录作为起点，不补发历史公告。`})
      }
      if (!job.trial && !study.versions.length) {
        await add({type:'notice',reason:'no_disclosures',text:'本次没有新的公告版本。已跳过模型分析。'})
        return {...result, notify:false}
      }
      context.disclosures = items
      if (!job.trial) context.new_versions = study.versions
    }
    const prior = automation ? await previousReview(automation) : undefined
    if (prior) {
      const previous = evidenceIn(prior.blocks,input.codes).filter(item => visibleAsOf(item,study.asOf))
      const companies = new Set<string>()
      const primary = previous.filter(item => {
        if (!item.code || companies.has(item.code)) return false
        companies.add(item.code)
        return true
      })
      context.previous = [...primary, ...previous.filter(item => !primary.includes(item))].slice(0,20)
        .map(({code,title,as_of,period,published_at,updated_at,source,text}) => ({code,title,as_of,period,published_at,updated_at,source,text:text.slice(0,600)}))
    }
    if (!direct && key) {
      if (input.use_knowledge && input.document_ids?.length && !unattended) {
        await stage('检索本轮选定的研究资料')
        const hits = await lookup(input.prompt)
        context.selected_evidence = [...(Array.isArray(context.selected_evidence) ? context.selected_evidence : []), ...hits]
      }
      if (unattended && !disclosure && input.strategy) {
        await stage('按任务保存的筛选策略核对候选与依据')
        context.screen = await study.query({ kind:'screen' })
      }
      await stage('核对本轮上下文并启动研究')
      if (job.attempt > 1) await deleteSession(sessionKey(job))
      result.model = preferences.model
      if (input.max_output_tokens !== undefined) {
        const [reserved] = (await storage.query(`UPDATE app.runs SET model=$1 WHERE id=$2 AND lease=$3
          AND status='running' AND expires_at>now() RETURNING id`,[preferences.model,job.id,job.lease])).rows
        if (!reserved) throw problem(409,'任务已停止，未发起模型请求')
      }
      temporary = await scratch(job.lease!)
      const workspace = await runWorkspace(job.chat_id,signal,unattended,temporary.path)
      const response = await runAgent({
        workspace:{...workspace,async execute(request,data) {
          const value = await workspace.execute(request,data)
          if (request.action !== 'calculate') return value
          if (!value || !('result' in value)) throw problem(422,'未取得脚本结果')
          const replayable = !input.use_knowledge && !input.use_mcp && !input.use_memory && !input.source_run_id
          const snapshot = replayable ? await fileStore(job.chat_id).snapshot(data) : undefined
          const table = calculationTable(value.result,value.sort)
          const id = await study.cite({
            source:calculationSource,title:'脚本计算结果',as_of:study.asOf,
            text:JSON.stringify({...value,snapshot,table}),
          })
          return {value:value.result,table,
            omitted_fields:value.omitted,
            sort_error:value.sort && !table?.sort ? '排序未应用，请检查列名和数值类型' : undefined,
            windows:value.windows.length ? value.windows : undefined,evidence_id:id} satisfies CalculationOutput
        }},
        model:preferences.model, baseUrl:preferences.base_url, apiKey:key, sessionKey:sessionKey(job),
        prompt:input.prompt, context:JSON.stringify({...context, intent, autonomous:unattended}),
        asOf:study.asOf, codes:input.codes, skill:input.skill,
        mcp,
        maxSteps:input.max_steps ?? 20, maxOutputTokens:input.max_output_tokens, signal, emit,
        onUsage:usage => { result.usage = usage },
        finance:query => study.query(query),presentWidget:unattended ? undefined : presentWidget,
        searchKnowledge:input.use_knowledge && input.document_ids?.length !== 0 ? lookup : undefined,
        proposeAutomation:async spec => propose(spec), proposeMemory:async text => remember(text),
      })
      await writing
      result.model = response.model
      result.usage = response.usage
      warning = response.limited ?? response.warning
      result.blocks = blocks.filter(block => block.type !== 'text')
      if (response.text) result.blocks.push({type:'text',text:response.text})
    } else if (!direct && !unattended && intent === 'automation') {
      propose()
    } else if (!direct && !unattended && intent === 'memory') {
      const prompt = requestPrompt(input)
      remember(prompt.replace(/^(?:请你?|帮我)?(?:记住|保存偏好)[，,：:\s]*/,'') || prompt)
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
      if (disclosure) {
        await add({type:'notice',text:'已核对公告目录。当前未连接模型，未分析公告正文。'})
      } else if (intent === 'screen' || (unattended && input.strategy)) {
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
      if (!direct && !disclosure && (findings.length || input.codes.length)) await add({type:'notice',text:'当前未连接模型，仅展示已核对的数据与资料。'})
    }
    if (draft) {
      await add(draft)
      if (result.blocks !== blocks) result.blocks.push(draft)
      result.status = 'waiting'
    }
    const unverified = unattended && !disclosure && !study.observations.length && !result.blocks.some(block => block.type === 'evidence')
    if (warning || study.partial || unverified || incompleteWidget()) {
      const cause = warning ?? (unverified ? '没有取得可核验的研究依据。' : '部分资料未能核实。')
      const consequence = job.trial && !automation ? '请检查研究范围与数据来源，重新试跑后再确认。' : automation ? '本次不更新跟踪基线。' : ''
      result.blocks.push({type:'notice',reason:'partial',text:cause + consequence})
    } else if (automation && !job.trial && !draft) {
      applyReview(result,automation,prior,study.observations)
    }
    return result
  } catch (error) {
    await writing.catch(()=>undefined)
    return {...result, status:'failed', blocks:blocks.filter(block=>block.type !== 'text'),
      error: signal.aborted ? '本次执行中断或超时，请重试。' : safeError(error)}
  } finally {
    if (temporary) {
      await temporary.dispose().catch(() => console.warn('临时目录清理失败，将在后台重试'))
    }
  }
}
