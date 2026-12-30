import { useState } from 'react'
import { ArrowUp, Save } from 'lucide-react'
import type { BoardTile, WidgetSpec } from '@stockllm/contracts'
import { runPath } from '@/hooks/use-run-stream'
import { useSubmitStudy } from '@/hooks/use-submit-study'
import { RequestError } from '@/components/management/Management'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isPersonal, metricChoices, tileLabel } from './catalog'
import { WidgetContent, WidgetRefresh } from './WidgetContent'

type Props = {
  tile:BoardTile
  stale:boolean
  pending:boolean
  error:Error | null
  onClose:() => void
  onSave:(tile:BoardTile) => void
}

export function WidgetDetail({tile,stale,pending,error,onClose,onSave}:Props) {
  const [spec,setSpec] = useState<WidgetSpec>(tile.spec)
  const [prompt,setPrompt] = useState('')
  const send = useSubmitStudy('',run => { window.location.hash = `chat/${runPath(run.chat_id, run.id)}` })
  const busy = pending || send.pending
  const personal = isPersonal(spec)
  const price = spec.kind === 'quote' || spec.kind === 'candles'
  const days = spec.days ?? 90
  const periods = [...new Set([30,90,180,365,days])].sort((left,right) => left-right)
  const changed = days !== (tile.spec.days ?? 90) || spec.kind !== tile.spec.kind ||
    (spec.metric ?? 'operating_cash_flow') !== (tile.spec.metric ?? 'operating_cash_flow')
  const preview = {...tile,spec}
  const label = tileLabel({...preview,title:undefined})
  const submit = () => {
    if (!prompt.trim() || busy || personal) return
    send.submit({
      intent:'chat',data_mode:spec.data_mode,codes:spec.codes,prompt:prompt.trim(),
      widget:{spec,width:tile.width,height:tile.height},
    },[])
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent showCloseButton={!busy} className="flex max-h-[92dvh] flex-col overflow-y-auto sm:max-w-3xl">
      <DialogHeader className="pr-7">
        <div className="flex items-center gap-2">
          <DialogTitle className="min-w-0 wrap-anywhere">{tile.title || label}</DialogTitle>
          <WidgetRefresh tile={preview} />
        </div>
        <DialogDescription>
          {tile.title && `${label} · `}{spec.codes.length > 1 && `${spec.codes.join('、')} · `}
          {personal ? '工作台动态数据' : '市场数据'}
          {price && ` · 近 ${days} 天`}
          {spec.kind === 'financials' && (spec.codes.length > 1 ? ' · 最近共同报告期' : ' · 最近披露与历年年报')}
          {stale && ' · 原磁贴已被修改或删除，当前预览保留打开时的配置。'}
        </DialogDescription>
      </DialogHeader>
      {!personal && <div inert={busy} className="flex flex-wrap items-center gap-2">
        {price && <>
          <ToggleGroup value={[spec.kind]} variant="outline" size="sm" aria-label="行情视图"
            onValueChange={([kind]) => { if (kind === 'quote' || kind === 'candles') setSpec({...spec,kind}) }}>
            <ToggleGroupItem value="quote">收盘</ToggleGroupItem>
            <ToggleGroupItem value="candles">K 线</ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup className="flex-wrap" value={[String(days)]} size="sm" aria-label="行情周期"
            onValueChange={([value]) => { if (value) setSpec({...spec,days:Number(value)}) }}>
            {periods.map(period => <ToggleGroupItem key={period} value={String(period)}>{period} 天</ToggleGroupItem>)}
          </ToggleGroup>
        </>}
        {spec.kind === 'financials' && <Select items={metricChoices} value={spec.metric ?? 'operating_cash_flow'}
          onValueChange={metric => { if (metric) setSpec({...spec,metric}) }}>
          <SelectTrigger size="sm" aria-label="切换财务指标"><SelectValue /></SelectTrigger>
          <SelectContent><SelectGroup>
            {metricChoices.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>}
        {changed && <Button className="ml-auto" size="sm" variant="outline" disabled={busy} onClick={() => onSave(preview)}>
          <Save data-icon="inline-start" />{stale ? '另存到抽屉' : '应用到磁贴'}
        </Button>}
      </div>}
      <div className="flex h-[min(45dvh,25rem)] min-h-48 flex-col gap-3">
        <WidgetContent tile={preview} expanded />
      </div>
      <RequestError error={error ?? send.error} />
      {!personal && <form onSubmit={event => { event.preventDefault(); submit() }}>
        <InputGroup>
          <InputGroupTextarea aria-label="围绕磁贴提问" placeholder="想进一步了解什么？" value={prompt}
            maxLength={8000} readOnly={busy} className="max-h-36 min-h-14" onChange={event => setPrompt(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault()
                submit()
              }
            }} />
          <InputGroupAddon align="block-end">
            <span className="text-xs text-muted-foreground">新对话将按当前条件重新取数</span>
            <InputGroupButton className="ml-auto" aria-label="发送到新对话" type="submit" variant="default"
              size="icon-sm" disabled={busy || !prompt.trim()}>{send.pending ? <Spinner /> : <ArrowUp />}</InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>}
    </DialogContent>
  </Dialog>
}
