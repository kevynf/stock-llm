import { useId, type ReactNode } from 'react'
import { CircleAlert, ShieldAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'

export type ManagementProps = { onOpenChat: (chatId: string) => void }

export function RequestError({ error, retry }: { error: Error | null; retry?: () => void }) {
  if (!error) return null
  return <Alert variant="destructive">
    <CircleAlert />
    <AlertTitle>{retry ? '暂时无法加载' : '操作未完成'}</AlertTitle>
    <AlertDescription className="flex flex-wrap items-center gap-2">
      {error.message}
      {retry && <Button size="sm" variant="outline" type="button" onClick={retry}>重试</Button>}
    </AlertDescription>
  </Alert>
}

export function QueryState({ query }: { query: { isPending: boolean; error: Error | null; refetch: () => unknown } }) {
  if (query.isPending) return <div role="status" className="flex flex-col gap-3">
    <span className="sr-only">正在加载</span>
    <Skeleton className="h-5 w-1/3" />
    <Skeleton className="h-5 w-2/3" />
  </div>
  return <RequestError error={query.error} retry={() => void query.refetch()} />
}

export function ConfirmAction({ title, description, action, destructive, pending, error, onCancel, onConfirm, children }: {
  title: string
  description: string
  action: string
  destructive?: boolean
  pending: boolean
  error: Error | null
  onCancel: () => void
  onConfirm: () => void
  children?: ReactNode
}) {
  return <AlertDialog open onOpenChange={(open) => { if (!open && !pending) onCancel() }}>
    <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
      <AlertDialogHeader>
        <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
        <AlertDialogDescription className="wrap-anywhere">{description}</AlertDialogDescription>
      </AlertDialogHeader>
      {children}
      <RequestError error={error} />
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
        <AlertDialogAction disabled={pending} variant={destructive ? 'destructive' : 'default'} onClick={onConfirm}>
          {pending && <Spinner data-icon="inline-start" />}{action}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}

type ContextPermissions = { use_memory?: boolean; use_knowledge?: boolean }

export function ContextFields({ value, onChange }: {
  value: ContextPermissions
  onChange: (patch: ContextPermissions) => void
}) {
  const id = useId()
  return <FieldSet>
    <FieldLegend variant="label">允许模型使用的资料</FieldLegend>
    <FieldGroup data-slot="checkbox-group">
      <Field orientation="horizontal">
        <Checkbox id={`${id}-memory`} checked={value.use_memory ?? false} onCheckedChange={(checked) => onChange({ use_memory: checked })} />
        <FieldLabel htmlFor={`${id}-memory`}>长期偏好</FieldLabel>
      </Field>
      <Field orientation="horizontal">
        <Checkbox id={`${id}-knowledge`} checked={value.use_knowledge ?? false} onCheckedChange={(checked) => onChange({ use_knowledge: checked })} />
        <FieldLabel htmlFor={`${id}-knowledge`}>知识库文档</FieldLabel>
      </Field>
    </FieldGroup>
    {(value.use_memory || value.use_knowledge) && <Alert>
      <ShieldAlert /><AlertTitle>资料可能发送给外部模型</AlertTitle>
      <AlertDescription>启用后，相关{value.use_memory && '偏好'}{value.use_memory && value.use_knowledge && '和'}{value.use_knowledge && '文档片段'}可能随请求发送至配置的模型服务。请确认你有权分享这些内容。</AlertDescription>
    </Alert>}
  </FieldSet>
}
