import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Download, FolderOpen, RotateCcw, Trash2 } from 'lucide-react'
import type { Thread, WorkspaceFile } from '@stockllm/contracts'
import { request } from '@/api'
import { threadsQuery } from '@/hooks/workspace-queries'
import { resetKnowledgeCaches } from '@/hooks/use-documents'
import { formatDataTime } from '@/lib/date'
import { ConfirmAction, QueryState, RequestError } from '@/components/management/Management'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { Textarea } from '@/components/ui/textarea'

type Draft = {name:string;text:string;base?:string}
type Action = {kind:'save';file:Draft} | {kind:'copy';name:string;target:string}

function Files({id}:{id:string}) {
  const client = useQueryClient()
  const path = '/api/v1/threads/'+id
  const threads = useQuery(threadsQuery)
  const files = useQuery({queryKey:['files',id],queryFn:()=>request<WorkspaceFile[]>(path+'/files'),refetchInterval:5000})
  const [draft,setDraft] = useState<Draft>()
  const [confirm,setConfirm] = useState<Action>()
  const [target,setTarget] = useState('')
  const [notice,setNotice] = useState('')
  const load = useMutation({
    mutationFn:({name,version}:{name:string;version?:string}) => request<{text:string;base:string}>(
      path+'/file?'+new URLSearchParams(version ? {name,version} : {name})),
    onSuccess:(value,{name,version})=>{
      setDraft({name,text:value.text,base:version ? draft?.base : value.base})
      setNotice(version ? '已载入旧版本，保存后才会更新当前文件。' : '')
    },
  })
  const change = useMutation({
    mutationFn:(action:Action) => action.kind === 'save'
      ? request<void>(path+'/file',{method:'PUT',body:JSON.stringify({...action.file,confirm:!!confirm})})
      : request<void>(path+'/copy',{method:'POST',body:JSON.stringify({...action,confirm:!!confirm})}),
    onSuccess:(_,action)=>{
      setConfirm(undefined)
      setNotice(action.kind === 'copy' ? '已创建独立副本。' : '文件已保存。')
      setDraft(undefined)
      setTarget('')
      void client.invalidateQueries({queryKey:['files']})
    },
  })
  function submit(action:Action) {
    change.reset()
    const name = action.kind === 'save' ? action.file.name : action.name
    if (name.toUpperCase()==='AGENTS.MD') setConfirm(action)
    else change.mutate(action)
  }
  const pending = change.isPending || load.isPending
  const file = files.data?.find(item => item.name === draft?.name)
  return <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-6">
    <QueryState query={files} />
    <RequestError error={load.error || change.error} />
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    {!draft ? <>
      <Button variant="outline" disabled={pending} onClick={()=>{setNotice('');setDraft({name:'',text:''})}}>新建文件</Button>
      <Input type="file" aria-label="导入工作区文件" accept=".txt,.md,.csv,.json,.js,.tsv" disabled={pending}
        onChange={async event=>{
          const input = event.currentTarget
          const selected = input.files?.[0]
          input.value = ''
          if (!selected) return
          if (selected.size > 2097152) return setNotice('文件超过 2 MiB。')
          try {
            const text = new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer())
            setNotice('')
            setDraft({name:selected.name,text})
          } catch { setNotice('无法读取，请使用 UTF-8 文本。') }
        }} />
      {!files.data?.length && <p className="text-sm text-muted-foreground">可新建或导入 TXT、Markdown、CSV、TSV、JSON 和 JavaScript 文件，每个最多 2 MiB。</p>}
      {files.data?.map(item=><Button variant="ghost" key={item.name} disabled={pending}
        className="justify-between" onClick={()=>load.mutate({name:item.name})}>
        <span className="truncate">{item.name}</span><span className="text-xs text-muted-foreground">{item.bytes} B</span>
      </Button>)}
    </> : <>
      <div className="flex items-center gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="返回文件列表" disabled={pending} onClick={()=>{setDraft(undefined);setTarget('');setNotice('');change.reset()}}><ArrowLeft /></Button>
        <Input aria-label="文件名" placeholder="研究笔记.md" value={draft.name} disabled={!!draft.base || pending}
          onChange={e=>setDraft({...draft,name:e.target.value})} />
      </div>
      <Textarea className="min-h-56 font-mono text-sm" aria-label="文件内容" disabled={pending} value={draft.text}
        onChange={e=>setDraft({...draft,text:e.target.value})} />
      <div className="flex gap-2">
        <Button disabled={pending || !draft.name} onClick={()=>submit({kind:'save',file:draft})}>保存</Button>
        <Button variant="outline" disabled={!draft.name} onClick={()=>{
          const a = document.createElement('a')
          a.download = draft.name
          a.href = URL.createObjectURL(new Blob([draft.text],{type:'text/plain;charset=utf-8'}))
          a.click()
          setTimeout(()=>URL.revokeObjectURL(a.href),1000)
        }}><Download />下载</Button>
      </div>
      {draft.base && <>
        <div className="flex gap-2">
          <select className="min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" aria-label="目标对话" value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">选择目标对话</option>
            {threads.data?.filter(t=>t.id!==id).map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
          <Button variant="outline" disabled={!target || pending} onClick={()=>submit({kind:'copy',target,name:draft.name})}>复制已保存版本</Button>
        </div>
        {!!file?.versions.length && <h3 className="text-sm font-medium">历史版本</h3>}
        {file?.versions.map(version=><Button variant="ghost" disabled={pending} key={version}
          className="justify-between" onClick={()=>load.mutate({name:draft.name,version})}>
          <span className="truncate tabular-nums">{formatDataTime(new Date(Number(version.split('-')[0])).toISOString())}</span>
          <span className="inline-flex items-center gap-1"><RotateCcw data-icon="inline-start" />载入</span>
        </Button>)}
      </>}
    </>}
    {confirm && <ConfirmAction title="更新 AGENTS.md？" description="此文件将自动作为所在对话后续研究的工作说明。"
      action="确认" pending={pending} error={change.error} onCancel={()=>setConfirm(undefined)} onConfirm={()=>change.mutate(confirm)} />}
  </div>
}

export function WorkspaceFiles({id}:{id:string}) {
  return <Sheet>
    <SheetTrigger render={<Button variant="ghost" size="icon-sm" aria-label="对话文件" title="对话文件" />}><FolderOpen /></SheetTrigger>
    <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
      <SheetHeader><SheetTitle>对话文件</SheetTitle><SheetDescription>本对话的 Agent 可读写这些文件，读取的内容可能发送给模型。保留最近 10 个旧版本。</SheetDescription></SheetHeader>
      <Files key={id} id={id} />
    </SheetContent>
  </Sheet>
}

export function Trash({openChat}:{openChat:(id:string)=>void}) {
  const client = useQueryClient()
  const [open,setOpen] = useState(false)
  const [confirm,setConfirm] = useState(false)
  const deleted = useQuery({queryKey:['trash'],queryFn:()=>request<(Thread & {deleted_at:string})[]>('/api/v1/trash'),enabled:open})
  const update = useMutation({
    mutationFn:(id:string)=>id ? request('/api/v1/trash/'+id+'/restore',{method:'POST',body:'{}'})
      : request('/api/v1/trash',{method:'DELETE',body:JSON.stringify({confirm:true})}),
    onSuccess:async (_,id)=>{
      setConfirm(false)
      await Promise.all([client.invalidateQueries({queryKey:['trash']}),client.invalidateQueries(threadsQuery),resetKnowledgeCaches(client)])
      if (id) {setOpen(false);openChat(id)}
    },
  })
  return <SidebarMenuItem><Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger render={<SidebarMenuButton tooltip="回收站" />}><Trash2 /><span>回收站</span></SheetTrigger>
    <SheetContent>
      <SheetHeader><SheetTitle>回收站</SheetTitle><SheetDescription>对话、专属附件和文件保留 30 天。</SheetDescription></SheetHeader>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-6">
        <QueryState query={deleted} /><RequestError error={update.error} />
        {deleted.data?.length===0 && <p className="text-sm text-muted-foreground">回收站为空</p>}
        {deleted.data?.map(t=><div className="flex items-center gap-2" key={t.id}>
          <div className="min-w-0 flex-1"><p className="truncate text-sm">{t.title}</p><p className="text-xs text-muted-foreground">{formatDataTime(t.deleted_at)}</p></div>
          <Button size="sm" variant="outline" disabled={update.isPending} onClick={()=>update.mutate(t.id)}>恢复</Button>
        </div>)}
        {!!deleted.data?.length && <Button variant="destructive" disabled={update.isPending} onClick={()=>setConfirm(true)}>清空回收站</Button>}
      </div>
      {confirm && <ConfirmAction destructive title="永久清空回收站？" description="所有已删除的对话、专属附件和文件将无法恢复。"
        action="永久删除" pending={update.isPending} error={update.error} onCancel={()=>setConfirm(false)} onConfirm={()=>update.mutate('')} />}
    </SheetContent>
  </Sheet></SidebarMenuItem>
}
