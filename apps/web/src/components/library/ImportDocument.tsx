import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import { documentAccept, documentIssue, importDocument } from '@/hooks/use-documents'
import { usePreferences } from '@/hooks/use-preferences'
import { RequestError } from '@/components/management/Management'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { codePattern, ScopeFields, type Visibility } from './ScopeFields'

export function ImportDocument({ onClose }: { onClose: () => void }) {
  const client = useQueryClient()
  const prefs = usePreferences()
  const [file, setFile] = useState<File>()
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [code, setCode] = useState('')
  const [publishedAt, setPublishedAt] = useState('')
  const [visibility, setVisibility] = useState<Visibility>({ scope: 'personal' })
  const [embedding, setEmbedding] = useState(false)
  const allowEmbedding = embedding && prefs.data?.embedding_configured === true
  const issue = file && documentIssue(file)
  const badCode = Boolean(code && !codePattern.test(code))
  const canImport = title.trim() && (file || text.trim()) && !badCode && !issue &&
    (visibility.scope === 'personal' || visibility.scope_id)
  const upload = useMutation({
    mutationFn: () => importDocument(client, file ?? text, {
      ...visibility, title: title.trim(), code: code || undefined, published_at: publishedAt || undefined,
      source: source.trim() || file?.name, allow_embedding: allowEmbedding,
    }),
    onSuccess: onClose,
  })
  return <Dialog open onOpenChange={(open) => { if (!open && !upload.isPending) onClose() }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" showCloseButton={!upload.isPending}>
      <DialogHeader>
        <DialogTitle>导入文档</DialogTitle>
        <DialogDescription>选择 PDF、TXT 或 Markdown 文件，或直接粘贴正文。单份不超过 8 MB。</DialogDescription>
      </DialogHeader>
      <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => {
        event.preventDefault()
        if (canImport && !upload.isPending) upload.mutate()
      }}>
        <FieldGroup>
          <FieldSet disabled={upload.isPending}>
          <Field data-invalid={Boolean(issue)}>
            <FieldLabel htmlFor="library-file">本地文件</FieldLabel>
            <Input type="file" id="library-file" accept={documentAccept} aria-invalid={Boolean(issue)}
              onChange={(event) => {
                const next = event.currentTarget.files?.[0]
                if (!title.trim() || title === file?.name) setTitle(next?.name ?? '')
                setFile(next)
                upload.reset()
              }} />
            {issue && <FieldError>{issue}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="library-title">标题</FieldLabel>
            <Input id="library-title" required maxLength={300} value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          {!file && <Field>
            <FieldLabel htmlFor="library-text">正文</FieldLabel>
            <Textarea id="library-text" required className="max-h-48" value={text} onChange={(event) => setText(event.target.value)} />
          </Field>}
          <Field>
            <FieldLabel htmlFor="library-source">来源（可选）</FieldLabel>
            <Input id="library-source" value={source} maxLength={2048} placeholder={file?.name ?? '发布方或原文链接'} onChange={(event) => setSource(event.target.value)} />
          </Field>
          <FieldGroup className="sm:flex-row">
            <Field data-invalid={badCode}>
              <FieldLabel htmlFor="library-code">证券代码（可选）</FieldLabel>
              <Input id="library-code" inputMode="numeric" maxLength={6} value={code} aria-invalid={badCode} onChange={(event) => setCode(event.target.value)} />
              {badCode && <FieldError>请输入 6 位证券代码。</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="library-date">公开日期（可选）</FieldLabel>
              <Input id="library-date" type="date" value={publishedAt} onChange={(event) => setPublishedAt(event.target.value)} />
            </Field>
          </FieldGroup>
          <ScopeFields value={visibility} onChange={setVisibility} />
          {file && /\.pdf$/i.test(file.name) && <FieldDescription>PDF 由本机可选的 pypdf 插件按页提取文字，不支持纯扫描件。</FieldDescription>}
          <Field orientation="horizontal" data-disabled={!prefs.data?.embedding_configured}>
            <Checkbox id="library-embed" checked={allowEmbedding} disabled={!prefs.data?.embedding_configured} onCheckedChange={setEmbedding} />
            <FieldLabel htmlFor="library-embed" className="flex-wrap">
              允许向量化此文档{prefs.data && !prefs.data.embedding_configured && <Badge variant="outline">服务未就绪</Badge>}
            </FieldLabel>
          </Field>
          {allowEmbedding && <Alert>
            <ShieldAlert /><AlertTitle>可能向外部服务发送正文</AlertTitle>
            <AlertDescription>向量化会把文档内容提交给配置的嵌入模型。仅在允许分享原文时开启。</AlertDescription>
          </Alert>}
          {prefs.data?.use_knowledge && <Alert>
            <ShieldAlert /><AlertDescription>已允许模型使用知识库。研究时，符合范围的片段可能发送至外部模型。</AlertDescription>
          </Alert>}
          </FieldSet>
          <RequestError error={upload.error ?? prefs.error} />
        </FieldGroup>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" disabled={upload.isPending} />}>取消</DialogClose>
          <Button type="submit" disabled={!canImport || upload.isPending}>
            {upload.isPending && <Spinner data-icon="inline-start" />}{allowEmbedding ? '确认向量化并导入' : '确认导入'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
