import { useState } from 'react'
import { Plus, ShieldAlert } from 'lucide-react'
import type { McpServer, Preferences } from '@stockllm/contracts'
import { ConfirmAction, RequestError } from '@/components/management/Management'
import { MarketBindings, marketLabels, McpDiscovery } from './McpTools'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { useSavePreferences, validEndpoint } from './preferences'
import { mcpNames } from '@/lib/study'

function McpEditor({ saved, index, onClose }: { saved: Preferences; index: number; onClose: () => void }) {
  const existing = saved.mcp[index]
  const builtin = existing?.builtin
  const [name, setName] = useState(existing?.name ?? '')
  const [address, setAddress] = useState(existing?.url ?? '')
  const [tools, setTools] = useState(existing?.tools.join(', ') ?? '')
  const [bindings, setBindings] = useState<NonNullable<McpServer['market']>>(existing?.market ?? {})
  const [enabled, setEnabled] = useState(existing?.enabled ?? false)
  const allowed = [...new Set(tools.split(/[\s,，、]+/).filter(Boolean))]
  const badName = Boolean(name && !/^[a-zA-Z0-9_-]{1,48}$/.test(name.trim()))
  const duplicate = saved.mcp.some((item, position) => position !== index && (item.name === name.trim() ||
    (item.enabled && enabled && item.name.replaceAll('-', '_') === name.trim().replaceAll('-', '_'))))
  const badUrl = Boolean(address && !validEndpoint(address.trim()))
  const badTools = allowed.length > 48 || allowed.some((tool) => !/^[a-zA-Z0-9_.-]{1,128}$/.test(tool))
  const missingTools = enabled && !allowed.length
  const market = Object.fromEntries(Object.entries(bindings).filter(([,tool]) => allowed.includes(tool)))
  const conflict = enabled && saved.mcp.some((server, position) => position !== index && server.enabled &&
    Object.keys(server.market ?? {}).some(kind => Object.hasOwn(market,kind)))
  const mcp = saved.mcp.slice()
  mcp[index] = { builtin, name: name.trim(), url: address.trim(), enabled, tools: allowed, market:Object.keys(market).length ? market : undefined }
  const save = useSavePreferences(saved, { mcp }, onClose)
  const canDiscover = name.trim() && address.trim() && !badName && !duplicate && !badUrl
  const canSave = canDiscover && !badTools && !missingTools && !conflict
  return <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose() }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!save.isPending}>
      <DialogHeader>
        <DialogTitle>{builtin ? mcpNames[builtin] : existing ? '编辑 MCP 服务' : '添加 MCP 服务'}</DialogTitle>
        <DialogDescription>{builtin === 'aktools' ? '内置服务按需在本机启动，无需填写地址。发现工具后可调整授权范围。'
          : builtin ? '官方远程 MCP，提供网页搜索和正文读取。免密钥访问有用量限制。搜索词和目标网址会发送给服务商。'
          : '仅连接可信服务，逐项授权只读工具。服务地址中请勿填写密钥。'}</DialogDescription>
      </DialogHeader>
      <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => {
        event.preventDefault()
        if (canSave && !save.isPending) save.mutate()
      }}>
        <FieldSet disabled={save.isPending}>
          <FieldGroup>
            {!builtin && <><Field data-invalid={badName || duplicate}>
              <FieldLabel htmlFor="mcp-name">服务名称</FieldLabel>
              <Input id="mcp-name" required maxLength={48} placeholder="aktools" value={name} aria-invalid={badName || duplicate}
                onChange={(event) => setName(event.target.value)} />
              {badName && <FieldError>请使用字母、数字、短横线或下划线。</FieldError>}
              {duplicate && <FieldError>已有同名服务，请修改名称。</FieldError>}
            </Field>
            <Field data-invalid={badUrl}>
              <FieldLabel htmlFor="mcp-url">服务地址</FieldLabel>
              <Input id="mcp-url" type="url" required spellCheck={false} placeholder="https://example.com/mcp" value={address}
                aria-invalid={badUrl} onChange={event => {
                  setAddress(event.target.value)
                  if (event.target.value.trim() !== address.trim() && existing) {
                    setEnabled(false)
                    setTools('')
                    setBindings({})
                  }
                }} />
              {badUrl && <FieldError>仅支持 HTTPS 或本机 HTTP，不含登录信息、查询参数或片段。</FieldError>}
            </Field></>}
            {canDiscover && <McpDiscovery key={`${name.trim()}/${address.trim()}`} name={name.trim()} url={address.trim()} builtin={builtin}
              tools={allowed} onChange={selected => setTools(selected.join(', '))} />}
            <Field data-invalid={badTools || missingTools}>
              <FieldLabel htmlFor="mcp-tools">允许调用的只读工具</FieldLabel>
              <Textarea id="mcp-tools" value={tools} readOnly={!!builtin} spellCheck={false} className="max-h-40" placeholder="search_interfaces, describe_interface, get_data"
                aria-invalid={badTools || missingTools} onChange={(event) => setTools(event.target.value)} />
              {!builtin && <FieldDescription>用逗号或换行分隔完整工具名，最多 48 项。</FieldDescription>}
              {badTools && <FieldError>请检查数量与名称。每项限 128 个字母、数字、点、下划线或短横线。</FieldError>}
              {missingTools && <FieldError>启用服务前请至少指定一个只读工具。</FieldError>}
            </Field>
            {builtin ? builtin === 'aktools' && allowed.includes('get_data') && <Field orientation="horizontal">
              <Checkbox id="aktools-search" checked={market.search === 'get_data'} onCheckedChange={checked => setBindings(checked ? {search:'get_data'} : {})} />
              <FieldLabel htmlFor="aktools-search">将 get_data 专用于证券搜索</FieldLabel>
            </Field> : allowed.length > 0 && !badTools && <MarketBindings tools={allowed} value={market} onChange={setBindings} />}
            {conflict && <FieldError>已有启用的服务绑定了同一项金融数据，请先解除原绑定。</FieldError>}
            <Field orientation="horizontal">
              <Checkbox id="mcp-active" checked={enabled} onCheckedChange={setEnabled} />
              <FieldLabel htmlFor="mcp-active">启用此服务</FieldLabel>
            </Field>
            {enabled && <Alert><ShieldAlert /><AlertDescription>授权 MCP 的研究任务在调用工具时会把请求参数发送到该服务。</AlertDescription></Alert>}
            <RequestError error={save.error} />
          </FieldGroup>
        </FieldSet>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" type="button" disabled={save.isPending} />}>取消</DialogClose>
          <Button type="submit" disabled={save.isPending || !canSave}>
            {save.isPending && <Spinner data-icon="inline-start" />}{enabled ? '确认授权并保存' : '保存服务'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

export function McpSettings({ saved }: { saved: Preferences }) {
  const [editing, setEditing] = useState<number>()
  const [removing, setRemoving] = useState<McpServer>()
  const remove = useSavePreferences(saved, { mcp: saved.mcp.filter((server) => server.name !== removing?.name) }, () => setRemoving(undefined))
  return <Card>
    <CardHeader>
      <CardTitle>MCP 服务</CardTitle>
      <CardDescription>启用服务后，还需在对话或任务中授权。最多添加 12 个外部服务。</CardDescription>
      <CardAction><Button disabled={saved.mcp.filter(server => !server.builtin).length >= 12} onClick={() => setEditing(saved.mcp.length)}>
        <Plus data-icon="inline-start" />添加服务
      </Button></CardAction>
    </CardHeader>
    <CardContent>
        <Table className="min-w-[600px]">
          <TableHeader><TableRow>
            <TableHead>服务与地址</TableHead><TableHead>状态</TableHead><TableHead>允许的工具</TableHead><TableHead className="text-right">操作</TableHead>
          </TableRow></TableHeader>
          <TableBody>{saved.mcp.map((server, index) => <TableRow key={server.name}>
            <TableCell className="min-w-40 max-w-xs">
              <p className="truncate font-medium">{server.builtin ? mcpNames[server.builtin] : server.name}</p>
              <p className="whitespace-normal text-xs text-muted-foreground wrap-anywhere">{server.builtin === 'aktools' ? '内置 · 本地 stdio' : server.builtin ? '内置 · 网页搜索与读取 · ' + server.url : server.url}</p>
            </TableCell>
            <TableCell><Badge variant={server.enabled ? 'secondary' : 'outline'}>{server.enabled ? '已启用' : '已停用'}</Badge></TableCell>
            <TableCell className="min-w-36 whitespace-normal wrap-anywhere">
              {server.tools.join('、') || '未授权'}
              {Object.entries(server.market ?? {}).map(([kind,tool]) => <p key={kind} className="text-xs text-muted-foreground">
                {marketLabels[kind as keyof typeof marketLabels]} · {tool}
              </p>)}
            </TableCell>
            <TableCell><div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditing(index)}>编辑</Button>
              {!server.builtin && <Button variant="destructive" size="sm" onClick={() => { remove.reset(); setRemoving(server) }}>移除</Button>}
            </div></TableCell>
          </TableRow>)}</TableBody>
        </Table>
    </CardContent>
    {editing !== undefined && <McpEditor saved={saved} index={editing} onClose={() => setEditing(undefined)} />}
    {removing && <ConfirmAction title="移除 MCP 服务？" description={`后续任务无法再使用 ${removing.name} 的工具。`}
      action="确认移除" destructive pending={remove.isPending} error={remove.error}
      onCancel={() => setRemoving(undefined)} onConfirm={() => remove.mutate()} />}
  </Card>
}
