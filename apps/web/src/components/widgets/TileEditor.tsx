import { useState } from 'react'
import type { BoardTile } from '@stockllm/contracts'
import { StockPicker } from '@/components/chat/StockPicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fits, isPersonal, metricChoices, tileLabel, type EditableTile } from './catalog'

type Props = {
  tile:EditableTile
  tiles:BoardTile[]
  stale:boolean
  pending:boolean
  error:Error | null
  onSave:(tile:EditableTile) => void
  onClose:() => void
}

export function TileEditor({tile,tiles,stale,pending,error,onSave,onClose}: Props) {
  const [draft,setDraft] = useState(tile)
  const {spec} = draft
  const position = stale ? null : draft.position
  const personal = isPersonal(spec)
  const maxCodes = spec.kind === 'financials' ? 6 : 1
  const invalid = !personal && (!spec.codes.length || spec.codes.length > maxCodes)
  const conflict = position && !fits(tiles,draft,position.col,position.row)
  const numberFields = [
    {key:'width',label:'宽度（格）',max:6,value:draft.width},
    {key:'height',label:'高度（格）',max:4,value:draft.height},
    ...(position ? [
      {key:'col',label:'起始列',max:6,value:position.col+1},
      {key:'row',label:'起始行',max:100,value:position.row+1},
    ] : []),
  ]
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose() }}>
    <DialogContent showCloseButton={!pending} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>编辑磁贴</DialogTitle>
        <DialogDescription>{stale ? '原磁贴已被修改或删除。可将当前配置另存到抽屉，保留其他窗口的更改。'
          : '宽度按列，高度按行。修改后只影响这张磁贴。'}</DialogDescription>
      </DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={event => {
        event.preventDefault()
        if (invalid || conflict || pending) return
        onSave({...draft,title:draft.title?.trim() || undefined})
      }}>
        <FieldGroup inert={pending} className="gap-4">
          <Field>
            <FieldLabel htmlFor="tile-title">标题</FieldLabel>
            <Input id="tile-title" placeholder={tileLabel({...draft,title:undefined})} maxLength={56} value={draft.title ?? ''}
              onChange={event => setDraft({...draft,title:event.target.value})} />
          </Field>
          {!personal && <StockPicker mode={spec.data_mode} codes={spec.codes} single={maxCodes === 1}
            maxCompanies={maxCodes === 1 ? undefined : maxCodes}
            onChange={codes => setDraft({...draft,spec:{...spec,codes}})} />}
          {invalid && <FieldError>请选择{maxCodes === 1 ? '一家' : '一至六家'}公司。</FieldError>}
          {spec.kind === 'financials' && <Field>
            <FieldLabel htmlFor="tile-metric">财务指标</FieldLabel>
            <Select items={metricChoices} value={spec.metric ?? 'operating_cash_flow'} onValueChange={value => {
              if (value) setDraft({...draft,spec:{...spec,metric:value}})
            }}>
              <SelectTrigger id="tile-metric" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>
                {metricChoices.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
              </SelectGroup></SelectContent>
            </Select>
          </Field>}
          {(spec.kind === 'candles' || spec.kind === 'quote') && <Field>
            <FieldLabel htmlFor="tile-days">最近天数</FieldLabel>
            <Input type="number" min={5} max={365} required id="tile-days" value={Number.isNaN(spec.days) ? '' : spec.days ?? 90}
              onChange={event => setDraft({...draft,spec:{...spec,days:event.target.valueAsNumber}})} />
          </Field>}
          <FieldGroup className="grid grid-cols-2 gap-3">
            {numberFields.map(field => <Field key={field.key}>
              <FieldLabel htmlFor={`tile-${field.key}`}>{field.label}</FieldLabel>
              <Input type="number" min={1} max={field.max} required id={`tile-${field.key}`}
                value={Number.isFinite(field.value) ? field.value : ''} onChange={event => {
                  const next = event.target.valueAsNumber
                  if (draft.id && position && (field.key === 'col' || field.key === 'row')) {
                    setDraft({...draft,position:{...position,[field.key]:next-1}})
                  } else setDraft({...draft,[field.key]:next})
                }} />
            </Field>)}
          </FieldGroup>
          {conflict && <FieldError>该位置超出网格或已有磁贴，请调整位置或尺寸。</FieldError>}
          {error && <FieldError>{error.message}</FieldError>}
        </FieldGroup>
        <DialogFooter>
          <DialogClose disabled={pending} render={<Button type="button" variant="outline" />}>取消</DialogClose>
          <Button type="submit" disabled={Boolean(invalid || conflict || pending)}>{stale ? '另存到抽屉' : '保存磁贴'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
