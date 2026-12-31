import { useId } from 'react'
import { documentLimitIssue, mcpSummary, outputBudgetIssue, strategies } from '@/lib/study'
import { shanghaiToday } from '@/lib/date'
import { useDocuments } from '@/hooks/use-documents'
import type { Strategy, Study } from '@stockllm/contracts'
import { usePreferences, useSkills } from '@/hooks/use-preferences'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export function MarketFields({ study, change }: {
  study: Study
  change: (patch: Partial<Study>) => void
}) {
  const id = useId()
  return <Field>
    <FieldLabel htmlFor={id}>截止日期</FieldLabel>
    <Input id={id} type="date" value={study.as_of ?? ''} min="1990-01-01" max={shanghaiToday()} onChange={event => change({ as_of: event.target.value || undefined })} />
    <FieldDescription>留空使用最新可用数据。</FieldDescription>
  </Field>
}

export function StrategyField({ value, onChange }: { value: Strategy; onChange: (strategy: Strategy) => void }) {
  return <Field>
    <FieldLabel>筛选策略</FieldLabel>
    <ToggleGroup variant="outline" spacing={0} aria-label="筛选策略" value={[value]} onValueChange={values => { if (values.length) onChange(values[0] as Strategy) }}>
      {Object.entries(strategies).map(([key, text]) => <ToggleGroupItem key={key} value={key}>{text}</ToggleGroupItem>)}
    </ToggleGroup>
  </Field>
}

export function ContextFields({ study, change, chatId, automationId, attachmentCount = 0 }: {
  study: Study
  change: (patch: Partial<Study>) => void
  chatId: string
  automationId?: string
  attachmentCount?: number
}) {
  const id = useId()
  const skills = useSkills()
  const prefs = usePreferences()
  const hasFiles = attachmentCount > 0
  const documentIssue = documentLimitIssue(study, attachmentCount)
  const knowledge = hasFiles || (study.use_knowledge ?? prefs.data?.use_knowledge ?? false)
  const documents = useDocuments(knowledge)
  const available = documents.data?.filter(item => item.scope === 'personal'
    || (item.scope === 'chat' && item.scope_id === chatId)
    || (item.scope === 'automation' && automationId && item.scope_id === automationId))
  const selected = study.document_ids ?? []
  const skillItems = [{ value: '', label: '自动选择' }, ...(skills.data ?? []).map(skill => ({ value: skill.id, label: skill.name }))]
  const enabledMcp = prefs.data?.mcp.filter(server => server.enabled && server.tools.length) ?? []
  const mcpAvailable = enabledMcp.length > 0
  const budgetIssue = outputBudgetIssue(study.max_output_tokens)

  return <FieldGroup>
    <Field>
      <FieldLabel htmlFor={`${id}-skill`}>研究方法 · Skill</FieldLabel>
      <Select items={skillItems} value={study.skill ?? ''} onValueChange={value => change({ skill: value || undefined })}>
        <SelectTrigger id={`${id}-skill`} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectGroup>
          {skillItems.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
      {skills.error && <FieldDescription>{skills.error.message}</FieldDescription>}
      {study.skill && <FieldDescription>{skills.data?.find(item => item.id === study.skill)?.description ?? study.skill}</FieldDescription>}
    </Field>
    <FieldSet>
      <FieldLegend variant="label">允许使用</FieldLegend>
      <Field orientation="horizontal">
        <Checkbox id={`${id}-memory`} checked={study.use_memory ?? prefs.data?.use_memory ?? false} onCheckedChange={checked => change({ use_memory: checked })} />
        <FieldLabel htmlFor={`${id}-memory`}>研究偏好与记忆</FieldLabel>
      </Field>
      <Field orientation="horizontal" data-disabled={hasFiles}>
        <Checkbox id={`${id}-knowledge`} checked={knowledge} disabled={hasFiles} onCheckedChange={checked => change({ use_knowledge: checked, document_ids: undefined })} />
        <FieldLabel htmlFor={`${id}-knowledge`} className="flex-wrap">
          知识库资料{hasFiles && <Badge variant="outline">本次含附件</Badge>}
        </FieldLabel>
      </Field>
      <Field orientation="horizontal" data-disabled={!mcpAvailable && !study.use_mcp}>
        <Checkbox id={`${id}-mcp`} checked={study.use_mcp ?? false} disabled={!mcpAvailable && !study.use_mcp}
          onCheckedChange={checked => change({use_mcp:checked,mcp_scope:checked ? enabledMcp : undefined})} />
        <FieldLabel htmlFor={`${id}-mcp`} className="flex-wrap">
          已授权的 MCP 工具{prefs.data && !mcpAvailable && <Badge variant="outline">暂无可用工具</Badge>}
        </FieldLabel>
      </Field>
      {study.use_mcp && <FieldDescription className="wrap-anywhere">{mcpSummary(study.mcp_scope)}</FieldDescription>}
      {study.use_mcp && mcpAvailable && mcpSummary(study.mcp_scope) !== mcpSummary(enabledMcp) &&
        <Button type="button" variant="outline" size="sm" onClick={() => change({mcp_scope:enabledMcp})}>更新至当前工具清单</Button>}
      {prefs.error && <FieldDescription>{prefs.error.message}</FieldDescription>}
    </FieldSet>
    {knowledge && <FieldSet>
      <FieldLegend variant="label">资料范围</FieldLegend>
      <FieldDescription>{hasFiles ? '只使用附件及下方勾选的资料。' : '不勾选时，在本次研究可访问的资料中检索。'}</FieldDescription>
      {documents.isError && <FieldDescription>{documents.error.message}</FieldDescription>}
      {documents.isSuccess && !available?.length && <FieldDescription>暂无可用资料。</FieldDescription>}
      <div className="flex max-h-44 flex-col gap-2 overflow-y-auto">
        {available?.map(item => <Field key={item.id} orientation="horizontal">
          <Checkbox
            id={`${id}-${item.id}`}
            checked={selected.includes(item.id)}
            onCheckedChange={checked => {
              const ids = checked ? [...selected, item.id] : selected.filter(value => value !== item.id)
              change({ use_knowledge: true, document_ids: ids.length ? ids : undefined })
            }}
          />
          <FieldLabel htmlFor={`${id}-${item.id}`} className="min-w-0">
            <span className="truncate" title={item.title}>{item.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{item.scope === 'personal' ? '个人' : item.scope === 'chat' ? '对话' : '任务'} · {item.version}</span>
          </FieldLabel>
        </Field>)}
      </div>
      {documentIssue && <FieldError>{documentIssue}</FieldError>}
    </FieldSet>}
    <FieldSet>
      <FieldLegend variant="label">高级设置</FieldLegend>
      <Field data-invalid={Boolean(budgetIssue)}>
        <FieldLabel htmlFor={`${id}-output`}>总输出上限（Token）</FieldLabel>
        <Input id={`${id}-output`} type="number" min={512} max={65536} step={1} placeholder="512–65536，留空使用默认值"
          aria-invalid={Boolean(budgetIssue)} aria-describedby={`${id}-output-hint`}
          value={study.max_output_tokens ?? ''}
          onChange={event => change({ max_output_tokens: event.target.value ? event.target.valueAsNumber : undefined })} />
        <FieldDescription id={`${id}-output-hint`}>单次研究中，所有轮次的模型回复共用这一上限。</FieldDescription>
        {budgetIssue && <FieldError>{budgetIssue}</FieldError>}
      </Field>
    </FieldSet>
  </FieldGroup>
}
