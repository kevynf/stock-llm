import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Upload } from 'lucide-react'
import { request } from '@/api'
import type { Skill } from '@stockllm/contracts'
import { EmptyState } from '@/components/EmptyState'
import { useSkills } from '@/hooks/use-preferences'
import { QueryState, RequestError } from '@/components/management/Management'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'

export function SkillSettings() {
  const client = useQueryClient()
  const skills = useSkills()
  const [adding, setAdding] = useState(false)
  const [content, setContent] = useState('')
  const [fileError, setFileError] = useState('')
  const [reading, setReading] = useState(false)
  const upload = useMutation({
    mutationFn: () => request<Skill>('/api/v1/agent/skills', { method: 'POST', body: JSON.stringify({ content }) }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['skills'] })
      setContent('')
      setAdding(false)
    },
  })
  async function load(file?: File) {
    if (!file) return
    setContent('')
    setFileError('')
    upload.reset()
    if (file.size > 32 * 1024) {
      setFileError('文件不能超过 32 KiB。')
      return
    }
    setReading(true)
    try {
      setContent(await file.text())
    } catch {
      setFileError('读取失败，请重新选择文件。')
    } finally {
      setReading(false)
    }
  }
  return <Card>
    <CardHeader>
      <CardTitle>研究方法 · Skills</CardTitle>
      <CardDescription>导入后可在对话和自动化任务中选用。</CardDescription>
      <CardAction><Button onClick={() => { upload.reset(); setFileError(''); setContent(''); setAdding(true) }}><Upload data-icon="inline-start" />导入 Skill</Button></CardAction>
    </CardHeader>
    <CardContent className="flex flex-col gap-3">
      <QueryState query={skills} />
      {upload.isSuccess && !adding && <Alert role="status"><Check /><AlertDescription>已导入 {upload.data.name}。</AlertDescription></Alert>}
      {skills.data?.length === 0 && <EmptyState title="还没有研究方法" description="导入可信的 SKILL.md，保存常用研究步骤。" />}
      {skills.data?.length ? <Table>
        <TableHeader><TableRow><TableHead>名称与标识</TableHead><TableHead>用途</TableHead></TableRow></TableHeader>
        <TableBody>{skills.data.map((skill) => <TableRow key={skill.id}>
          <TableCell className="min-w-36 max-w-64">
            <p className="truncate font-medium" title={skill.name}>{skill.name}</p>
            <p className="truncate font-mono text-xs text-muted-foreground" title={skill.id}>{skill.id}</p>
          </TableCell>
          <TableCell className="min-w-44 whitespace-normal wrap-anywhere">{skill.description}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : null}
    </CardContent>
    {adding && <Dialog open onOpenChange={(open) => { if (!open && !upload.isPending && !reading) setAdding(false) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" showCloseButton={!upload.isPending && !reading}>
        <DialogHeader>
          <DialogTitle>导入 Skill</DialogTitle>
          <DialogDescription>选择或粘贴 SKILL.md，核对研究说明后再导入。仅支持含 name 和 description 的独立文本，不运行脚本。</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(fileError)} data-disabled={reading || upload.isPending}>
            <FieldLabel htmlFor="skill-file">Markdown 文件（最多 32 KiB）</FieldLabel>
            <Input id="skill-file" type="file" accept=".md" aria-invalid={Boolean(fileError)} disabled={reading || upload.isPending}
              onChange={(event) => void load(event.target.files?.[0])} />
            {fileError && <FieldError>{fileError}</FieldError>}
          </Field>
          <Field data-disabled={reading || upload.isPending}>
            <FieldLabel htmlFor="skill-text">SKILL.md 正文</FieldLabel>
            <Textarea id="skill-text" value={content} disabled={reading || upload.isPending} className="max-h-64" spellCheck={false}
              onChange={(event) => { setContent(event.target.value); setFileError('') }} />
          </Field>
          <RequestError error={upload.error} />
        </FieldGroup>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={reading || upload.isPending} />}>取消</DialogClose>
          <Button disabled={reading || !content.trim() || upload.isPending} onClick={() => upload.mutate()}>
            {upload.isPending && <Spinner data-icon="inline-start" />}确认导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </Card>
}
