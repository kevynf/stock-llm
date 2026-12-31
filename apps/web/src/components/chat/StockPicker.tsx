import { useEffect, useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Search, Star, X } from 'lucide-react'
import type { McpServer, Mode } from '@stockllm/contracts'
import { useWatchlist } from '@/hooks/use-watchlist'
import { request } from '@/api'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'

type Stock = { code: string; name: string; sector?: string }

export function StockPicker({ mode, codes, onChange, mcp, single = false, label = '研究股票', maxCompanies, showWatchlist = true }: {
  mode: Mode
  mcp?: McpServer[]
  codes: string[]
  onChange: (codes: string[]) => void
  single?: boolean
  label?: string
  maxCompanies?: number
  showWatchlist?: boolean
}) {
  const id = useId()
  const watchlist = useWatchlist()
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const input = text.trim()
  const parts = input.split(/[\s，,、]+/)
  const valid = parts.every(code => /^\d{6}$/.test(code)) && (!single || parts.length === 1)
  useEffect(() => {
    const timeout = window.setTimeout(() => setSearch(input), 280)
    return () => window.clearTimeout(timeout)
  }, [input])
  const server = mode === 'live' ? mcp?.find(server => server.enabled && server.market?.search) : undefined
  const results = useQuery({
    queryKey: ['stocks', mode, search, server],
    queryFn: ({ signal }) => server
      ? request<Stock[]>('/api/v1/stocks/search',{method:'POST',signal,body:JSON.stringify({q:search,server})},50_000)
      : request<Stock[]>(`/api/v1/stocks/search?${new URLSearchParams({ q: search, data_mode: mode })}`, { signal }),
    enabled: Boolean(search) && search === input && parts.length === 1,
    retry: false,
  })

  function choose(items: Stock[]) {
    setNames(current => ({ ...current, ...Object.fromEntries(items.filter(stock => stock.name).map(stock => [stock.code, stock.name])) }))
    onChange([...new Set([...(single ? [] : codes), ...items.map(stock => stock.code)])])
    setText('')
  }

  function add() {
    if (valid) choose(parts.map(code => results.data?.find(stock => stock.code === code) ?? { code, name: '' }))
    else if (input === search && results.data?.length === 1) choose(results.data)
  }

  const suggestions = input ? (input === search ? results.data : []) : showWatchlist ? watchlist.data : []
  const canAdd = valid || (input === search && results.data?.length === 1)
  return <Field>
    <div className="flex flex-wrap items-center gap-2">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {maxCompanies !== undefined && <span className="text-xs text-muted-foreground tabular-nums" role="status">
        已选 {codes.length} / {maxCompanies} 家公司
      </span>}
    </div>
    {server && <FieldDescription className="wrap-anywhere">通过 MCP 服务「{server.name}」搜索</FieldDescription>}
    <InputGroup>
      <InputGroupInput
        id={id}
        value={text}
        placeholder={single ? '输入股票名称或 6 位代码' : '股票名称或代码，多个代码用逗号分隔'}
        autoComplete="off"
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          add()
        }}
      />
      <InputGroupAddon>{results.isFetching ? <Spinner /> : <Search />}</InputGroupAddon>
      {canAdd && <InputGroupAddon align="inline-end">
        <InputGroupButton onClick={add}>
          <Plus data-icon="inline-start" />{single && codes.length ? '替换' : '添加'}
        </InputGroupButton>
      </InputGroupAddon>}
    </InputGroup>
    {input && search === input && (results.error || !results.isFetching && !results.data?.length && !valid) && <FieldDescription>
      {results.error ? `${results.error.message}，可以直接添加 6 位股票代码。` : '未找到匹配项，请核对股票名称或 6 位代码。'}
    </FieldDescription>}
    {!!suggestions?.length && <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
      {suggestions.slice(0, 30).map(stock => <Button
        key={stock.code}
        type="button"
        variant="ghost"
        size="sm"
        className="max-w-full"
        disabled={codes.includes(stock.code)}
        onClick={() => choose([stock])}
      >
        {!input && <Star data-icon="inline-start" />}<span className="truncate">{stock.name}</span>
        <span className="text-muted-foreground tabular-nums">{stock.code}</span>
      </Button>)}
    </div>}
    {!!codes.length && <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
      {codes.map(code => <Button
        key={code}
        type="button"
        variant="secondary"
        size="sm"
        className="max-w-full"
        onClick={() => onChange(codes.filter(item => item !== code))}
        aria-label={`取消选择 ${code}`}
      >
        <span className="truncate">{names[code] || watchlist.data?.find(item => item.code === code)?.name}</span>
        <span className="text-muted-foreground tabular-nums">{code}</span>
        <X data-icon="inline-end" />
      </Button>)}
    </div>}
  </Field>
}
