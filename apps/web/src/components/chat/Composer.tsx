import { useEffect, useRef, useState } from 'react'
import { ArrowUp, CalendarClock, ChartCandlestick, ChevronDown, Columns3, FileText, ListFilter, Paperclip, Settings2, Sparkles, Square, X } from 'lucide-react'
import type { Run, RunInput, Study } from '@stockllm/contracts'
import { documentAccept, documentIssue } from '@/hooks/use-documents'
import { useSubmitStudy } from '@/hooks/use-submit-study'
import { cn } from '@/lib/utils'
import { StockLLMIcon } from '@/components/StockLLMIcon'
import { RequestError } from '@/components/management/Management'
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentGroup, AttachmentMedia, AttachmentTitle } from '@/components/ui/attachment'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AutomationScope, useAutomationScope } from './AutomationFields'
import { companyLimit, companyLimitIssue, documentLimitIssue, outputBudget, outputBudgetIssue, strategies } from '@/lib/study'
import { ContextFields, MarketFields, StrategyField } from './StudyFields'
import { usePreferences, useSkills } from '@/hooks/use-preferences'
import { StockPicker } from './StockPicker'

export type Intent = NonNullable<RunInput['intent']>
export type FollowUp = {
  run: Run
  codes: string[]
  selection: string
  intent?: Intent
  evidenceIds?: string[]
  range?: Study['source_range']
}

const intents = {
  chat: '自由对话', research: '个股研究', screen: '股票筛选', compare: '公司比较', automation: '创建自动化', memory: '保存偏好',
}
const intentItems = Object.entries(intents).map(([value, label]) => ({ value, label }))
const actions = {
  research: { title: '研究一家公司', button: '开始研究', icon: ChartCandlestick },
  screen: { title: '筛选股票', button: '开始筛选', icon: ListFilter },
  compare: { title: '比较多家公司', button: '开始比较', icon: Columns3 },
}

const presets = {
  custom: { label: '自定义', prompt: '', watchlist: false, minimum: 0 },
  review: {
    label: '交易日自选复盘', watchlist: true, minimum: 1,
    prompt: '每个交易日 16:00 复盘各公司的收盘表现，汇总涨跌幅、成交量和重要公告，附上数据来源。',
  },
  disclosure: {
    label: '公告跟踪', watchlist: false, minimum: 1,
    prompt: '每天 18:00 检查新公告，按公司列出标题、披露时间、原文链接和待核实事项，仅在有变化时提醒。',
  },
  peers: {
    label: '每周同行比较', watchlist: false, minimum: 2,
    prompt: '每周五 17:00 比较同行公司的营收增速、净利润和经营现金流，标明报告期和来源，说明口径差异。',
  },
}
type Preset = keyof typeof presets

function directQuestion(intent: Intent, study: Study) {
  if (intent === 'research') return `研究 ${study.codes.join('、')} 的近期行情、经营表现和公告。`
  if (intent === 'compare') return `比较 ${study.codes.join('、')} 的经营表现和现金流，列出数据依据。`
  if (intent === 'screen') return `按${strategies[study.strategy ?? 'quality']}筛选${study.codes.join('、') || '股票'}，列出筛选结果与依据。`
  return ''
}

function attachmentKey(file: File) {
  return `${file.name}/${file.lastModified}/${file.size}`
}

export function Composer({ chatId, automationId, initialIntent, initialCodes, latest, followUp, clearFollowUp, onOpenChat, onSettings, onStop, stopping }: {
  chatId: string
  automationId?: string
  initialIntent: Intent
  initialCodes: string[]
  latest?: Run
  followUp?: FollowUp
  clearFollowUp: () => void
  onOpenChat: (id: string) => void
  onSettings: () => void
  onStop?: () => void
  stopping: boolean
}) {
  const question = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState<string>()
  const [intent, setIntent] = useState<Intent>(initialIntent)
  const [preset, setPreset] = useState<Preset>('custom')
  const drafts = useRef(new Map<Preset, Pick<Study, 'prompt' | 'watchlist' | 'strategy'>>())
  const [study, setStudy] = useState<Study>(() => ({
    prompt: '',
    codes: latest?.codes ?? initialCodes,
    data_mode: 'live',
    as_of: latest?.as_of,
    skill: latest?.skill,
    strategy: initialIntent === 'screen' ? 'quality' : undefined,
  }))
  const prefs = usePreferences()
  const skills = useSkills()
  const skill = skills.data?.find(item => item.id === study.skill)
  const direct = intent === 'research' || intent === 'screen' || intent === 'compare' ? intent : undefined
  const showDirect = !latest && direct
  const automation = intent === 'automation'
  const submitLabel = automation ? '生成草稿' : direct && actions[direct].button
  const welcome = !latest && !direct && !automation
  const watchlist = automation && (study.watchlist ?? study.prompt.includes('自选'))
  const automationStudy = { ...study, watchlist }
  const automationScope = useAutomationScope(automationStudy, presets[preset].minimum)
  const change = (patch: Partial<Study>) => {
    if (followUp && (patch.watchlist || (patch.data_mode && patch.data_mode !== followUp.run.data_mode) ||
      (patch.codes && (patch.codes.length !== followUp.codes.length || patch.codes.some(code => !followUp.codes.includes(code)))))) clearFollowUp()
    setStudy(current => ({ ...current, ...patch }))
  }
  function resetPresets() {
    drafts.current.clear()
    setPreset('custom')
  }
  function applyPreset(next: Preset) {
    if (next === preset) return
    drafts.current.set(preset, { prompt: study.prompt, watchlist: study.watchlist, strategy: study.strategy })
    const saved = drafts.current.get(next)
    const { prompt, watchlist } = saved ?? presets[next]
    change({ prompt, watchlist, strategy: next === 'custom' ? saved?.strategy : undefined })
    if (followUp) clearFollowUp()
    setPreset(next)
    question.current?.focus()
  }
  const send = useSubmitStudy(chatId, run => {
    setFiles([])
    setFileError(undefined)
    clearFollowUp()
    setIntent('chat')
    resetPresets()
    change({ prompt: '', strategy: undefined, watchlist: undefined, max_output_tokens: undefined })
    if (chatId !== run.chat_id) onOpenChat(run.chat_id)
    else question.current?.focus()
  })

  useEffect(() => {
    if (!followUp) return
    const { run, codes } = followUp
    const scheduling = followUp.intent === 'automation'
    resetPresets()
    setIntent(followUp.intent ?? 'chat')
    setStudy(current => ({
      ...current, codes, data_mode: run.data_mode, as_of: run.as_of, watchlist: undefined,
      strategy: scheduling ? run.strategy : undefined,
      max_output_tokens: scheduling ? run.max_output_tokens ?? current.max_output_tokens : current.max_output_tokens,
      prompt: current.prompt || (scheduling ? run.prompt : ''),
      ...(scheduling && { document_ids: undefined, use_memory: false, use_knowledge: false, use_mcp: false, mcp_scope: undefined }),
    }))
    question.current?.focus()
  }, [followUp])

  function selectIntent(next: Intent) {
    if (intent === next) return
    resetPresets()
    setIntent(next)
    change({ watchlist: undefined, strategy: next === 'screen' ? 'quality' : undefined, codes: next === 'research' ? study.codes.slice(0, 1) : study.codes })
    if (next !== 'chat' && next !== 'automation' && next !== 'memory') clearFollowUp()
  }

  const prompt = study.prompt.trim() || directQuestion(intent, study)
  const questionText = followUp && !automation ? `针对${followUp.selection}，${prompt}` : prompt
  const requestText = watchlist && !prompt.includes('自选') ? `${questionText}\n每次运行时读取最新自选股。` : questionText
  const missing = intent === 'research' && study.codes.length !== 1 ? '请选择一只股票。'
    : intent === 'compare' && study.codes.length < 2 ? '请至少选择两只股票。'
    : automation && !watchlist && prompt.includes('自选') ? '要求中提到了自选股，请切换运行范围或修改要求。'
    : automation && files.length ? '对话附件不能用于长期任务，请移除附件后选择个人知识库资料。'
    : requestText.length > 8000 ? '研究要求与引用合计不能超过 8000 字。'
    : (!automation && companyLimitIssue(study.codes.length)) || documentLimitIssue(study, files.length)
  const budgetIssue = outputBudgetIssue(study.max_output_tokens)
  const disabled = Boolean(!prompt || send.pending || missing || budgetIssue || onStop || (automation && automationScope.issue))
  const SubmitIcon = send.pending ? Spinner : ArrowUp
  const submit = () => {
    if (disabled) return
    send.submit({
      ...study,
      intent,
      strategy: intent === 'screen' || (automation && preset === 'custom') ? study.strategy : undefined,
      prompt: requestText,
      codes: watchlist ? [] : study.codes,
      watchlist: automation ? watchlist : undefined,
      source_run_id: followUp?.run.id,
      source_evidence_ids: followUp?.evidenceIds,
      source_range: followUp?.range,
      use_memory: study.use_memory ?? prefs.data?.use_memory ?? false,
      use_knowledge: files.length > 0 || (study.use_knowledge ?? prefs.data?.use_knowledge ?? false),
      use_mcp: study.use_mcp ?? false,
      as_of: automation ? undefined : study.as_of,
    }, files)
  }

  function addFiles(incoming: File[]) {
    const error = incoming.map(documentIssue).find(Boolean)
    setFileError(error)
    if (error) return
    setFiles(current => {
      const files = new Map(current.map(file => [attachmentKey(file), file]))
      for (const file of incoming) if (!files.has(attachmentKey(file))) files.set(attachmentKey(file), file)
      return [...files.values()]
    })
  }

  const scope = <>
    {!automation && <StockPicker mode={study.data_mode} single={intent === 'research'} codes={study.codes}
      maxCompanies={intent === 'research' ? undefined : companyLimit}
      mcp={study.use_mcp ? study.mcp_scope : undefined} onChange={codes => change({ codes })}
      label={intent === 'screen' ? '筛选范围（可选）' : '研究股票'} />}
    {(intent === 'screen' || (automation && study.strategy)) && <StrategyField value={study.strategy ?? 'quality'} onChange={strategy => change({
      strategy,
      ...(study.prompt === directQuestion('screen', study) && { prompt: directQuestion('screen', { ...study, strategy }) }),
    })} />}
    {!automation && <MarketFields study={study} change={change} />}
  </>

  return <div className={cn('mx-auto flex w-full min-w-0 shrink-0 flex-col gap-3 px-4 pb-4 sm:px-6',
    latest ? 'max-w-4xl' : welcome ? 'my-auto max-w-3xl py-8' : 'max-w-3xl pt-6 sm:pt-[min(8svh,5rem)]')}>
    {welcome && <div className="mb-3 flex flex-col items-center gap-4 text-center">
      <StockLLMIcon aria-hidden="true" className="size-10" />
      <h2 className="text-2xl font-medium tracking-tight sm:text-3xl">今天想研究什么？</h2>
    </div>}
    {showDirect && <div className="mb-3 flex flex-col gap-2">
      <h2 className="text-2xl font-medium tracking-tight">{actions[showDirect].title}</h2>
      <p className="text-sm text-muted-foreground">直接查询金融数据，无需模型密钥。{intent === 'screen' && '可以指定股票缩小筛选范围。'}</p>
    </div>}
    {automation && !latest && <h2 className="text-2xl font-medium tracking-tight">安排定期研究</h2>}
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={event => { event.preventDefault(); submit() }}
      onDragOver={event => event.preventDefault()}
      onDrop={event => {
        event.preventDefault()
        if (!send.pending && !automation) addFiles(Array.from(event.dataTransfer.files))
      }}
    >
      {showDirect && <FieldGroup>{scope}</FieldGroup>}
      {automation && <FieldGroup className="gap-3">
        <Field data-disabled={send.pending}>
          <FieldTitle id="automation-presets">自动化预设（可选）</FieldTitle>
          <ToggleGroup aria-labelledby="automation-presets" variant="outline" size="sm" className="max-w-full flex-wrap" disabled={send.pending}
            value={[preset]} onValueChange={([value]) => { if (value) applyPreset(value as Preset) }}>
            {Object.entries(presets).map(([key, item]) => <ToggleGroupItem key={key} value={key}>{item.label}</ToggleGroupItem>)}
          </ToggleGroup>
        </Field>
        <AutomationScope study={automationStudy} scope={automationScope} change={change} />
        <p className="text-xs text-muted-foreground">可修改时间和研究要求。按北京时间执行，试跑成功并确认后才会启用。</p>
      </FieldGroup>}
      <input
        type="file"
        ref={fileInput}
        hidden
        multiple
        accept={documentAccept}
        onChange={event => {
          addFiles(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
      {send.error && <RequestError error={send.error} />}
      {fileError && <FieldError>{fileError}</FieldError>}
      <FieldGroup>
        <Field>
          <FieldLabel className="sr-only" htmlFor="research-question">研究问题</FieldLabel>
          <InputGroup>
            {(followUp || files.length > 0 || study.max_output_tokens !== undefined || (!showDirect && ((automation ? study.strategy : study.codes.length > 0 || study.as_of) || skill || study.document_ids?.length))) && <InputGroupAddon align="block-start" className="min-w-0 flex-wrap">
              {followUp && <InputGroupButton className="max-w-full" variant="secondary" onClick={clearFollowUp} aria-label="移除追问引用">
                <span className="truncate" title={followUp.selection}>{followUp.selection}</span><X data-icon="inline-end" />
              </InputGroupButton>}
              {study.max_output_tokens !== undefined && <Badge variant="outline">总输出上限 {outputBudget(study)}</Badge>}
              {!showDirect && <>
                {!automation && !!study.codes.length && <Badge variant="secondary" title={study.codes.join('、')}>{study.codes.slice(0, 2).join(' · ')}{study.codes.length > 2 && ` 等 ${study.codes.length} 只`}</Badge>}
                {study.as_of && intent !== 'automation' && <Badge variant="outline">截至 {study.as_of}</Badge>}
                {automation && study.strategy && <Badge variant="secondary">{strategies[study.strategy]}</Badge>}
                {skill && <Badge variant="outline" className="max-w-full truncate">{skill.name}</Badge>}
                {!!study.document_ids?.length && <Badge variant="outline">{study.document_ids.length} 份资料</Badge>}
              </>}
              {!!files.length && <AttachmentGroup className="w-full">
                {files.map(file => <Attachment key={attachmentKey(file)} size="sm" state={send.attachmentState(file)}>
                  <AttachmentMedia variant="icon"><FileText /></AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle title={file.name}>{file.name}</AttachmentTitle>
                    <AttachmentDescription>{Math.ceil(file.size / 1024)} KB · 仅本对话</AttachmentDescription>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction type="button" aria-label={`移除 ${file.name}`} disabled={send.pending} onClick={() => setFiles(current => current.filter(item => item !== file))}><X /></AttachmentAction>
                  </AttachmentActions>
                </Attachment>)}
              </AttachmentGroup>}
            </InputGroupAddon>}
            <InputGroupTextarea
              id="research-question"
              ref={question}
              value={study.prompt}
              readOnly={send.pending}
              className="max-h-[min(22dvh,12rem)]"
              placeholder={direct ? '补充研究问题（可选）' : intent === 'automation' ? '例如，每个交易日收盘后跟踪我的自选股…' : intent === 'memory' ? '希望以后研究时记住哪些偏好？' : '输入问题，或拖入财报、公告与研究笔记…'}
              onChange={event => change({ prompt: event.target.value })}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault()
                  submit()
                }
              }}
            />
            <InputGroupAddon align="block-end" className="min-w-0 flex-wrap gap-1">
              {!automation && <Tooltip>
                <TooltipTrigger render={<InputGroupButton size="icon-sm" />} aria-label="添加附件" disabled={send.pending} onClick={() => fileInput.current?.click()}>
                  <Paperclip />
                </TooltipTrigger>
                <TooltipContent>添加 PDF、TXT 或 Markdown，每份最大 8 MB</TooltipContent>
              </Tooltip>}
              <Dialog>
                <DialogTrigger render={<InputGroupButton size="sm" disabled={send.pending} />} aria-label={automation ? '数据与资料' : '研究范围与 Skill'}>
                  <Settings2 data-icon="inline-start" /><span className="hidden sm:inline">{automation ? '数据与资料' : showDirect ? 'Skill 与资料' : '研究范围'}</span>
                </DialogTrigger>
                <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                  <DialogHeader>
                    <DialogTitle>{automation ? '数据与资料' : '研究范围与 Skill'}</DialogTitle>
                    <DialogDescription>{automation ? '新任务可引用个人知识库中的资料。每次运行时，' : '仅影响本次对话。'}授权的资料片段和偏好可随问题发送给模型服务。</DialogDescription>
                  </DialogHeader>
                  <FieldGroup>
                    {!showDirect && scope}
                    <ContextFields study={study} change={change} chatId={automation ? '' : chatId} automationId={automation ? undefined : automationId} attachmentCount={files.length} />
                  </FieldGroup>
                  <DialogFooter><DialogClose disabled={Boolean(budgetIssue)} render={<Button type="button" />}>完成</DialogClose></DialogFooter>
                </DialogContent>
              </Dialog>
              {!showDirect && <Select
                items={intentItems}
                value={intent}
                disabled={send.pending}
                onValueChange={value => { if (value) selectIntent(value as Intent) }}
              >
                <SelectTrigger size="sm" aria-label="任务类型"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{intentItems.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>}
              {onStop ? <InputGroupButton size="icon-sm" variant="secondary" className="ml-auto" disabled={stopping} onClick={onStop}
                aria-label="停止研究" title="停止研究">
                {stopping ? <Spinner /> : <Square />}
              </InputGroupButton> : <Tooltip>
                <TooltipTrigger
                  render={<InputGroupButton className="ml-auto" type="submit" variant="default" size={submitLabel ? 'sm' : 'icon-sm'} disabled={disabled} focusableWhenDisabled />}
                  aria-label={submitLabel ?? '发送问题'}
                >
                  <SubmitIcon data-icon={submitLabel ? 'inline-start' : undefined} />{submitLabel}
                </TooltipTrigger>
                <TooltipContent>{automation ? '生成待确认的草稿' : '发送问题'}，Shift + Enter 换行</TooltipContent>
              </Tooltip>}
            </InputGroupAddon>
          </InputGroup>
        </Field>
      </FieldGroup>
      {missing && <p role="status" className="text-sm text-muted-foreground">{missing}{!showDirect && direct && '请在研究范围中选择。'}</p>}
      {budgetIssue && <FieldError>{budgetIssue}请在高级设置中修改。</FieldError>}
      {send.pending && <p role="status" className="sr-only">{files.length ? '正在提交附件与问题…' : '正在提交研究…'}</p>}
    </form>
    {welcome && <div className="mt-1 grid grid-cols-2 gap-2 self-center sm:flex sm:flex-wrap sm:justify-center">
      {Object.entries(actions).map(([key, { icon: Icon }]) => <Button key={key} variant="outline" size="sm" onClick={() => selectIntent(key as Intent)}>
        <Icon data-icon="inline-start" />{intents[key as Intent]}
      </Button>)}
      <Button variant="outline" size="sm" onClick={() => { selectIntent('automation'); question.current?.focus() }}>
        <CalendarClock data-icon="inline-start" />定时复盘
      </Button>
    </div>}
    {showDirect && <div className="flex justify-center">
      <Button variant="ghost" size="sm" onClick={() => selectIntent('chat')}><Sparkles data-icon="inline-start" />切换到自由对话</Button>
    </div>}
    {welcome && prefs.data && !prefs.data.key_configured && <div className="flex flex-wrap items-center justify-center gap-1 text-xs text-muted-foreground">
      研究、筛选和比较无需密钥
      <Button size="xs" variant="link" onClick={onSettings}>配置模型<ChevronDown data-icon="inline-end" /></Button>
    </div>}
    {latest && <p className="text-center text-xs text-muted-foreground">请核对数据来源与披露时间，研究结果仅供参考。</p>}
  </div>
}
