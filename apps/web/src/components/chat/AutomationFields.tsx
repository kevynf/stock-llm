import { useId } from 'react'
import type { AutomationSpec, Study, Trigger } from '@stockllm/contracts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useWatchlist } from '@/hooks/use-watchlist'
import { StockPicker } from './StockPicker'
import { companyLimit, companyLimitIssue, documentLimitIssue, mcpSummary, outputBudget, outputBudgetIssue, strategies } from '@/lib/study'
import { ContextFields, StrategyField } from './StudyFields'

const triggers: Record<Trigger, string> = {
  manual: '手动', daily: '每天', trading_day: '交易日', weekly: '每周', disclosure: '新公告',
}
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((label, index) => ({ label, value: index + 1 }))

export function schedule(spec: AutomationSpec) {
  if (spec.trigger === 'manual') return '手动运行'
  if (spec.trigger === 'disclosure') return `每天 ${spec.time} 检查新公告`
  const trigger = spec.trigger === 'weekly' ? `每${weekdays[(spec.weekday ?? 1) - 1].label}` : triggers[spec.trigger]
  return `${trigger} ${spec.time}`
}

export function reviewFields(spec: AutomationSpec) {
  return {
    任务名称: spec.name,
    研究要求: spec.prompt,
    研究范围: spec.watchlist ? '运行时的自选股' : spec.codes.join('、') || '按研究要求',
    执行时间: schedule(spec),
    研究方法: spec.skill || '自动选择',
    筛选策略: spec.strategy ? strategies[spec.strategy] : '未指定',
    长期偏好: spec.use_memory ? '允许' : '不使用',
    知识库: spec.use_knowledge ? spec.document_ids?.join('、') || '个人与本任务的可用资料' : '不使用',
    MCP: spec.use_mcp ? mcpSummary(spec.mcp_scope) : '不使用',
    步数上限: String(spec.max_steps ?? '默认'),
    总输出上限: outputBudget(spec),
    结果: spec.changes_only ? '仅报告变化' : '每次报告',
  }
}

export function compareDrafts(before: AutomationSpec, after: AutomationSpec) {
  const old = reviewFields(before)
  const next = reviewFields(after)
  return (Object.keys(old) as (keyof typeof old)[]).flatMap(key =>
    old[key] === next[key] ? [] : [{ key, before: old[key], after: next[key] }])
}

export function AutomationChanges({ changes, labels = ['原值', '改为'] }: {
  changes: ReturnType<typeof compareDrafts>
  labels?: [string, string]
}) {
  return <dl className="flex min-w-0 flex-col gap-3">
    {changes.map(({ key, before, after }) => <div key={key} className="flex min-w-0 flex-col gap-1">
      <dt className="font-medium">{key}</dt>
      <dd className="text-muted-foreground whitespace-pre-wrap wrap-anywhere">{labels[0]}　{before}</dd>
      <dd className="whitespace-pre-wrap wrap-anywhere">{labels[1]}　{after}</dd>
    </div>)}
  </dl>
}

export function normalizeDraft(value: AutomationSpec): AutomationSpec {
  return {
    ...value, name: value.name.trim(), prompt: value.prompt.trim(), as_of: undefined,
    codes: value.watchlist ? [] : value.codes,
    strategy: value.trigger === 'disclosure' ? undefined : value.strategy,
    weekday: value.trigger === 'weekly' ? value.weekday ?? 1 : undefined,
    document_ids: value.use_knowledge ? value.document_ids : undefined,
    mcp_scope: value.use_mcp ? value.mcp_scope : undefined,
  }
}

export function useAutomationScope(study: Study, minimum = 0) {
  const watchlist = useWatchlist(Boolean(study.watchlist))
  const count = study.watchlist ? watchlist.data?.length ?? 0 : study.codes.length
  const issue = study.watchlist && watchlist.isPending ? '正在读取自选股…'
    : study.watchlist && watchlist.error ? '暂时无法读取自选股。'
    : study.watchlist && !count ? '自选股为空，请先添加公司或改用指定公司。'
    : count < minimum ? `请至少选择 ${minimum} 家公司。` : companyLimitIssue(count)
  const companies = watchlist.data?.map(item => `${item.name} ${item.code}`).join('、')
  return { count, issue, companies, retry: watchlist.error ? watchlist.refetch : undefined }
}

export function useAutomationDraft(value: AutomationSpec) {
  const draft = normalizeDraft(value)
  const scope = useAutomationScope(draft, draft.trigger === 'disclosure' ? 1 : 0)
  const valid = Boolean(draft.name && draft.prompt && !scope.issue && !outputBudgetIssue(draft.max_output_tokens) && !documentLimitIssue(draft))
  return { scope, draft, valid }
}

type Scope = ReturnType<typeof useAutomationScope>

export function AutomationScope({ study, change, scope }: {
  study: Study
  change: (patch: Partial<Study>) => void
  scope: Scope
}) {
  const id = useId()
  return <FieldGroup className="gap-3">
    <Field>
      <FieldTitle id={id}>运行范围</FieldTitle>
      <ToggleGroup aria-labelledby={id} variant="outline" size="sm" spacing={0}
        value={[study.watchlist ? 'watchlist' : 'fixed']}
        onValueChange={([value]) => { if (value) change({ watchlist: value === 'watchlist' }) }}>
        <ToggleGroupItem value="fixed">指定公司</ToggleGroupItem>
        <ToggleGroupItem value="watchlist">运行时自选股</ToggleGroupItem>
      </ToggleGroup>
      {study.watchlist && <FieldDescription className="max-h-20 overflow-y-auto">
        每次执行时读取最新自选股，最多 {companyLimit} 家。{scope.companies && `当前 ${scope.count} 家 · ${scope.companies}`}
      </FieldDescription>}
    </Field>
    {!study.watchlist && <StockPicker mode={study.data_mode} codes={study.codes} mcp={study.use_mcp ? study.mcp_scope : undefined}
      label="研究公司" maxCompanies={companyLimit} onChange={codes => change({ codes })} />}
    {scope.issue && <FieldDescription role="status">{scope.issue}
      {study.watchlist && scope.retry && <Button type="button" variant="link" size="xs" onClick={() => void scope.retry?.()}>重试</Button>}
    </FieldDescription>}
  </FieldGroup>
}

export function AutomationFields({ value, change, scope, automationId }: {
  value: AutomationSpec
  change: (patch: Partial<AutomationSpec>) => void
  scope: Scope
  automationId?: string
}) {
  const id = useId()
  return <FieldGroup>
    <Field>
      <FieldLabel htmlFor={`${id}-name`}>任务名称</FieldLabel>
      <Input id={`${id}-name`} value={value.name} required maxLength={120} onChange={event => change({ name: event.target.value })} />
    </Field>
    <Field>
      <FieldLabel htmlFor={`${id}-prompt`}>研究要求</FieldLabel>
      <Textarea id={`${id}-prompt`} className="max-h-44" required maxLength={8000} value={value.prompt} onChange={event => change({ prompt: event.target.value })} />
    </Field>
    <Field>
      <FieldTitle id={`${id}-trigger`}>触发条件</FieldTitle>
      <ToggleGroup aria-labelledby={`${id}-trigger`} variant="outline" size="sm" className="max-w-full flex-wrap"
        value={[value.trigger]} onValueChange={([trigger]) => { if (trigger) change({ trigger: trigger as Trigger }) }}>
        {Object.entries(triggers).map(([key, label]) => <ToggleGroupItem key={key} value={key}>{label}</ToggleGroupItem>)}
      </ToggleGroup>
    </Field>
    {value.trigger !== 'manual' && <FieldGroup className="sm:flex-row">
      {value.trigger === 'weekly' && <Field>
        <FieldLabel htmlFor={`${id}-day`}>星期</FieldLabel>
        <Select items={weekdays} value={value.weekday ?? 1} onValueChange={weekday => change({ weekday: weekday ?? 1 })}>
          <SelectTrigger id={`${id}-day`}><SelectValue /></SelectTrigger>
          <SelectContent><SelectGroup>
            {weekdays.map(day => <SelectItem key={day.value} value={day.value}>{day.label}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>
      </Field>}
      <Field>
        <FieldLabel htmlFor={`${id}-time`}>{value.trigger === 'disclosure' ? '公告检查时间' : '执行时间'}（北京时间）</FieldLabel>
        <Input id={`${id}-time`} type="time" required value={value.time} onChange={event => change({ time: event.target.value })} />
      </Field>
    </FieldGroup>}
    <AutomationScope study={value} change={change} scope={scope} />
    {value.trigger !== 'disclosure' && value.strategy && <StrategyField value={value.strategy} onChange={strategy => change({ strategy })} />}
    <ContextFields study={value} change={change} chatId="" automationId={automationId} />
    <Field>
      <FieldLabel htmlFor={`${id}-steps`}>模型步数上限</FieldLabel>
      <Input id={`${id}-steps`} type="number" min={1} max={30} placeholder="默认，最多 30 步" value={value.max_steps ?? ''}
        onChange={event => change({ max_steps: event.target.value ? event.target.valueAsNumber : undefined })} />
    </Field>
    <Field orientation="horizontal">
      <Checkbox id={`${id}-changes`} checked={value.changes_only} onCheckedChange={changes_only => change({ changes_only })} />
      <FieldLabel htmlFor={`${id}-changes`}>仅报告变化</FieldLabel>
    </Field>
  </FieldGroup>
}
