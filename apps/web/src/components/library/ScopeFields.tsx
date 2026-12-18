import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { automationsQuery, threadsQuery } from '@/hooks/workspace-queries'
import type { DocumentInput, Scope } from '@stockllm/contracts'
import { QueryState } from '@/components/management/Management'
import { Field, FieldDescription, FieldTitle } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export const scopeNames = { personal: '个人', chat: '指定对话', automation: '指定任务' }
export const codePattern = /^\d{6}$/
export type Visibility = Pick<DocumentInput, 'scope' | 'scope_id'>

export function ScopeFields({ value, onChange }: { value: Visibility; onChange: (value: Visibility) => void }) {
  const id = useId()
  const threads = useQuery({
    ...threadsQuery,
    enabled: value.scope === 'chat',
  })
  const automations = useQuery({
    ...automationsQuery,
    enabled: value.scope === 'automation',
  })
  const items = value.scope === 'chat'
    ? threads.data?.map((thread) => ({ label: thread.title, value: thread.id }))
    : automations.data?.map((task) => ({ label: task.name, value: task.id }))
  return <Field>
    <FieldTitle id={id}>资料范围</FieldTitle>
    <ToggleGroup aria-labelledby={id} variant="outline" spacing={0} size="sm" value={[value.scope]}
      onValueChange={([scope]) => { if (scope) onChange({ scope: scope as Scope }) }}>
      {Object.entries(scopeNames).map(([scope, label]) => <ToggleGroupItem key={scope} value={scope}>{label}</ToggleGroupItem>)}
    </ToggleGroup>
    {value.scope !== 'personal' && <>
      <QueryState query={value.scope === 'chat' ? threads : automations} />
      {items?.length === 0 && <FieldDescription>暂无可选的{value.scope === 'chat' ? '对话' : '自动化任务'}。</FieldDescription>}
      {items?.length ? <Select items={items} value={value.scope_id ?? null}
        onValueChange={(scopeId) => onChange({ scope: value.scope, scope_id: scopeId ?? undefined })}>
        <SelectTrigger className="w-full min-w-0" aria-label={scopeNames[value.scope]}>
          <SelectValue placeholder={value.scope === 'chat' ? '选择对话' : '选择任务'} />
        </SelectTrigger>
        <SelectContent><SelectGroup>
          {items.map((item) => <SelectItem key={item.value} value={item.value}><span className="block truncate" title={item.label}>{item.label}</span></SelectItem>)}
        </SelectGroup></SelectContent>
      </Select> : null}
    </>}
  </Field>
}
