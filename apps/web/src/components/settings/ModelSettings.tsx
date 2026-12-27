import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Check, Save, ShieldAlert } from 'lucide-react'
import { request } from '@/api'
import type { Preferences } from '@stockllm/contracts'
import { ConfirmAction, ContextFields, RequestError } from '@/components/management/Management'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useSavePreferences, validEndpoint, type PreferenceInput } from './preferences'

export function ModelSettings({ saved }: { saved: Preferences }) {
  const [draft, setDraft] = useState<Partial<PreferenceInput>>({})
  const [key, setKey] = useState('')
  const [remember, setRemember] = useState(false)
  const [clear, setClear] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const model = draft.model ?? saved.model
  const address = draft.base_url ?? saved.base_url
  const invalidAddress = !validEndpoint(address.trim())
  const invalidModel = !model.trim() || /\s/.test(model.trim())
  const memory = draft.use_memory ?? saved.use_memory ?? false
  const knowledge = draft.use_knowledge ?? saved.use_knowledge ?? false
  const newAddress = address.trim() !== saved.base_url
  const source = newAddress ? undefined : saved.key_source
  const dirty = newAddress || clear || model.trim() !== saved.model || Boolean(key.trim()) || memory !== saved.use_memory || knowledge !== saved.use_knowledge
  function resetKey() {
    setKey('')
    setRemember(false)
    setClear(false)
  }
  const test = useMutation({
    mutationFn: () => request<{ message: string }>('/api/v1/preferences/test', { method: 'POST', body: '{}' }, 60_000),
  })
  const save = useSavePreferences(saved, {
    model: model.trim(), base_url: address.trim(), api_key: key.trim() || undefined, use_memory: memory, use_knowledge: knowledge,
    key_action: clear ? 'clear' : key.trim() ? remember ? 'file' : 'memory' : undefined,
  }, () => {
    resetKey()
    setDraft({})
    setConfirming(false)
    test.reset()
  })
  const disabled = save.isPending || test.isPending
  return <Card>
    <CardHeader>
      <CardTitle>模型与资料权限</CardTitle>
      <CardDescription>保存后可测试连接。测试会向已保存的模型发送一次简短请求，可能产生费用。</CardDescription>
      <CardAction><Badge variant={saved.key_configured ? 'secondary' : 'outline'}>{saved.key_configured ? '已配置密钥' : '未配置密钥'}</Badge></CardAction>
    </CardHeader>
    <CardContent>
      <form id="model-preferences" onSubmit={(event) => {
        event.preventDefault()
        if (invalidAddress || invalidModel || disabled || !dirty) return
        if (newAddress || (memory && !saved.use_memory) || (knowledge && !saved.use_knowledge)) setConfirming(true)
        else save.mutate()
      }}>
        <FieldSet disabled={disabled}>
          <FieldGroup>
            <FieldGroup className="sm:flex-row">
              <Field data-invalid={invalidModel}>
                <FieldLabel htmlFor="pi-model">模型标识</FieldLabel>
                <Input id="pi-model" value={model} required maxLength={200} spellCheck={false} aria-invalid={invalidModel}
                  onChange={(event) => setDraft({ ...draft, model: event.target.value })} />
                {invalidModel && <FieldError>请输入不含空格的模型标识。</FieldError>}
              </Field>
              <Field data-invalid={invalidAddress}>
                <FieldLabel htmlFor="pi-base-url">API 地址</FieldLabel>
                <Input id="pi-base-url" type="url" required value={address} spellCheck={false} aria-invalid={invalidAddress}
                  onChange={(event) => { resetKey(); setDraft({ ...draft, base_url: event.target.value }) }} />
                {invalidAddress && <FieldError>使用 HTTPS 或本机 HTTP 地址，不含登录信息、查询参数或片段。</FieldError>}
              </Field>
            </FieldGroup>
            <Field>
              <FieldLabel htmlFor="pi-api-key">API 密钥</FieldLabel>
              <Input id="pi-api-key" type="password" autoComplete="new-password" value={key} maxLength={2048} spellCheck={false} disabled={source === 'environment' || clear}
                placeholder={saved.key_configured && !newAddress ? '留空保留已有密钥' : '输入模型服务密钥'} onChange={(event) => setKey(event.target.value)} />
              <FieldDescription>{source === 'environment' ? '密钥由环境变量管理。' : source === 'file' ? '当前密钥保存在本地 auth.json。' : '临时密钥在工作台服务退出后失效。'}</FieldDescription>
            </Field>
            {key.trim() && <Field orientation="horizontal">
              <Checkbox id="remember-key" checked={remember} onCheckedChange={setRemember} />
              <FieldLabel htmlFor="remember-key">记住密钥（明文写入 auth.json，随工作区移动）</FieldLabel>
            </Field>}
            {source === 'file' && key.trim() && !remember && <FieldDescription>保存后将移除原文件中的密钥，改用临时密钥。</FieldDescription>}
            {!key.trim() && (source === 'file' || source === 'memory') && <Field orientation="horizontal">
              <Checkbox id="clear-key" checked={clear} onCheckedChange={setClear} />
              <FieldLabel htmlFor="clear-key">保存时清除此地址的密钥</FieldLabel>
            </Field>}
            <ContextFields value={{ use_memory: memory, use_knowledge: knowledge }} onChange={(patch) => setDraft({ ...draft, ...patch })} />
            <FieldDescription>以上为对话默认权限。自动化按各自确认的权限执行。文档向量化需在导入时单独授权。</FieldDescription>
            {!confirming && <RequestError error={save.error} />}
            {!dirty && <RequestError error={test.error} />}
            {!dirty && !test.error && (test.data || save.isSuccess) && <Alert role="status">
              <Check /><AlertDescription>{test.data?.message ?? '模型设置已保存。'}</AlertDescription>
            </Alert>}
          </FieldGroup>
        </FieldSet>
      </form>
    </CardContent>
    <CardFooter className="flex-wrap gap-2">
      <Button form="model-preferences" type="submit" disabled={disabled || !dirty || invalidAddress || invalidModel}>
        {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />}保存设置
      </Button>
      <Button variant="outline" disabled={disabled || dirty || !saved.key_configured} onClick={() => test.mutate()}>
        {test.isPending && <Spinner data-icon="inline-start" />}测试连接
      </Button>
      {dirty && <Button variant="ghost" disabled={disabled} onClick={() => {
        resetKey()
        setDraft({})
        save.reset()
      }}>放弃更改</Button>}
    </CardFooter>
    {confirming && <ConfirmAction title="确认模型访问范围" action="确认保存"
      description={`模型服务地址为 ${address.trim()}。${newAddress && key.trim() ? '新密钥将绑定此地址。' : ''}`}
      pending={save.isPending} error={save.error} onCancel={() => { setConfirming(false); save.reset() }} onConfirm={() => save.mutate()}>
      {(memory || knowledge) && <Alert>
        <ShieldAlert /><AlertTitle>确认允许向外部模型发送资料</AlertTitle>
        <AlertDescription>{[memory && '长期偏好', knowledge && '知识库片段'].filter(Boolean).join('和')}可能随对话发送。请核对服务地址与资料权限。</AlertDescription>
      </Alert>}
    </ConfirmAction>}
  </Card>
}
