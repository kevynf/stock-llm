import { useMutation } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import type { McpServer, McpTool } from '@stockllm/contracts'
import { request } from '@/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { RequestError } from '@/components/management/Management'

export const marketLabels = { search:'证券搜索', financials:'财报', bars:'不复权日线' }
type Bindings = NonNullable<McpServer['market']>

export function McpDiscovery({ name, url, builtin, tools, onChange }: Pick<McpServer,'name'|'url'|'builtin'|'tools'> & {
  onChange: (tools: string[]) => void
}) {
  const discovery = useMutation({
    mutationFn:() => request<McpTool[]>('/api/v1/agent/mcp/tools', {
      method:'POST', body:JSON.stringify({name,url,builtin}),
    },builtin ? 40_000 : 20_000),
    gcTime:0,
  })
  const directory = useMutation({
    mutationFn:() => request<{code:string;name:string}[]>('/api/v1/agent/mcp/directory',{
      method:'POST', body:JSON.stringify({name,url,builtin}),
    },50_000),
    gcTime:0,
  })
  return <FieldGroup className="gap-2">
    <Field>
      <Button type="button" variant="outline" disabled={discovery.isPending} onClick={() => discovery.mutate()}>
        {discovery.isPending ? <Spinner data-icon="inline-start" /> : <Search data-icon="inline-start" />}发现工具
      </Button>
      <FieldDescription>连接该服务并读取工具目录。仅可勾选明确声明只读的工具，保存后授权生效。</FieldDescription>
    </Field>
    <RequestError error={discovery.error} />
    {discovery.data && <FieldSet className="max-h-52 overflow-y-auto">
      <FieldLegend variant="label">工具列表<Badge variant="secondary" className="ml-2">{discovery.data.length} 项</Badge></FieldLegend>
      {discovery.data.map(tool => <Field key={tool.name} orientation="horizontal" data-disabled={!tool.read_only}>
        <Checkbox id={`tool-${tool.name}`} disabled={!tool.read_only} checked={tools.includes(tool.name)}
          onCheckedChange={checked => onChange(checked ? [...tools,tool.name] : tools.filter(name => name !== tool.name))} />
        <FieldLabel htmlFor={`tool-${tool.name}`} className="min-w-0 flex-col items-start gap-1 wrap-anywhere">
          <span className="flex flex-wrap items-center gap-2">
            {tool.name}{!tool.read_only && <Badge variant="outline">缺少只读声明</Badge>}
          </span>
          {tool.description && <span className="line-clamp-2 text-xs text-muted-foreground">{tool.description}</span>}
        </FieldLabel>
      </Field>)}
    </FieldSet>}
    {discovery.data?.some(tool => tool.name === 'get_data' && tool.read_only) && <Field>
      <Button type="button" variant="outline" disabled={directory.isPending} onClick={() => directory.mutate()}>
        {directory.isPending && <Spinner data-icon="inline-start" />}试查 AKTools 证券目录
      </Button>
      <FieldDescription>仅本次通过 get_data 分页读取公开目录，在本机匹配 600519。不会保存授权。</FieldDescription>
      {directory.data && <FieldDescription role="status">
        {directory.data.length ? directory.data.map(stock => `${stock.name} ${stock.code}`).join('、') : '目录中没有匹配到 600519'}
      </FieldDescription>}
      <RequestError error={directory.error} />
    </Field>}
  </FieldGroup>
}

export function MarketBindings({ tools, value, onChange }: {
  tools: string[]
  value: Bindings
  onChange: (bindings: Bindings) => void
}) {
  return <FieldSet>
    <FieldLegend variant="label">金融数据绑定（可选）</FieldLegend>
    <FieldDescription>只影响已允许 MCP 的真实数据研究。绑定后由系统按固定参数查询，模型不能直接调用该工具。</FieldDescription>
    {(Object.keys(marketLabels) as (keyof Bindings)[]).map(kind => {
      const choices = [
        {value:'',label:'使用默认数据源'},
        ...tools.filter(tool => (tool !== 'get_data' || kind === 'search') &&
          (value[kind] === tool || !Object.values(value).includes(tool)))
          .map(tool => ({value:tool,label:tool === 'get_data' ? 'get_data · AKTools 证券目录' : tool})),
      ]
      return <Field key={kind}>
        <FieldLabel htmlFor={`binding-${kind}`}>{marketLabels[kind]}</FieldLabel>
        <Select items={choices} value={value[kind] ?? ''} onValueChange={tool => {
          const next = {...value}
          if (tool) next[kind] = tool
          else delete next[kind]
          onChange(next)
        }}>
          <SelectTrigger id={`binding-${kind}`} className="w-full min-w-0"><SelectValue className="truncate" /></SelectTrigger>
          <SelectContent><SelectGroup>
            {choices.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>
      </Field>
    })}
    <FieldDescription>除 AKTools 证券目录外，绑定工具须返回符合 StockLLM 契约的完整结构化数据。</FieldDescription>
  </FieldSet>
}
