import { useState, type DragEvent } from 'react'
import { Expand, GripVertical, Pencil, Search, Sparkles, Trash2, X } from 'lucide-react'
import type { BoardTile, TileDraft } from '@stockllm/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { drawerMatch, isPersonal, presets, tileLabel, widgets, type EditableTile } from './catalog'

type Props = {
  tiles:BoardTile[]
  pending:boolean
  generating:boolean
  onClose:() => void
  onGenerate:(text:string,done:() => void) => void
  onEdit:(tile:EditableTile) => void
  onInspect:(tile:BoardTile) => void
  onRemove:(tile:BoardTile) => void
  onPlace:(tile:EditableTile) => void
  onDrag?:(event:DragEvent,tile:EditableTile) => void
  onEnd:() => void
}

export function TileDrawer({tiles,pending,generating,onClose,onGenerate,onEdit,onInspect,onRemove,onPlace,onDrag,onEnd}:Props) {
  const [text,setText] = useState('')
  const [search,setSearch] = useState('')
  const saved = tiles.filter(tile => !tile.position)
  const available = presets.filter(tile => !drawerMatch(saved,tile))
  const term = search.trim().toLowerCase()
  const visible = saved.filter(tile => [tile.title,tileLabel({...tile,title:undefined}),widgets[tile.spec.kind].label,
    ...tile.spec.codes].join(' ').toLowerCase().includes(term))

  function entry(draft:TileDraft,existing?:BoardTile) {
    const label = tileLabel(draft)
    const Icon = widgets[draft.spec.kind].icon
    const instance = ():EditableTile => existing ?? {...draft,position:null}
    return <li key={existing?.id ?? draft.spec.kind} className="flex min-w-0 items-center gap-1">
      <Button type="button" variant="ghost" className="h-auto min-w-0 flex-1 justify-start px-1 py-2 md:cursor-grab md:active:cursor-grabbing"
        draggable={Boolean(onDrag) && !pending} disabled={pending} onDragStart={event => onDrag?.(event,instance())} onDragEnd={onEnd}
        onClick={event => { if (event.detail < 2) onPlace(instance()) }} aria-label={`放置${label}`}
        title={onDrag ? '拖到看板，或点击放入第一个空位' : '放入第一个空位'}>
        {onDrag && <GripVertical data-icon="inline-start" className="text-muted-foreground" />}<Icon data-icon="inline-start" />
        <span className="flex min-w-0 flex-col items-start gap-1 truncate">
          <span className="max-w-full truncate" title={label}>{label}</span>
          <span className="max-w-full truncate text-xs text-muted-foreground">
            {draft.width} × {draft.height} · {isPersonal(draft.spec) ? '工作台' : '市场数据'}
            {draft.spec.days && ` · ${draft.spec.days} 天`}{draft.spec.codes.length > 1 && ` · ${draft.spec.codes.length} 家`}
          </span>
        </span>
      </Button>
      {existing ? <>
        <Button size="icon-xs" variant="ghost" aria-label={`预览${label}`} title="查看详情与提问" disabled={pending} onClick={() => onInspect(existing)}><Expand /></Button>
        <Button size="icon-xs" variant="ghost" aria-label={`编辑${label}`} disabled={pending} onClick={() => onEdit(existing)}><Pencil /></Button>
        <Button size="icon-xs" variant="ghost" aria-label={`删除${label}`} disabled={pending} onClick={() => onRemove(existing)}><Trash2 /></Button>
      </> : <Button size="icon-xs" variant="ghost" title="配置后存入抽屉" aria-label={`自定义${label}`} disabled={pending}
        onClick={() => onEdit({...draft,position:null})}><Pencil /></Button>}
    </li>
  }

  return <aside aria-label="磁贴抽屉" className="flex h-full w-full shrink-0 flex-col gap-4 overflow-y-auto border-l bg-background p-4 md:w-80">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-base font-medium">磁贴抽屉</h2>
      <Button size="icon-sm" variant="ghost" aria-label="关闭抽屉" onClick={onClose}><X /></Button>
    </div>
    <form onSubmit={event => {
      event.preventDefault()
      if (text.trim() && !pending) {
        onGenerate(text.trim(),() => {
          setText(current => current === text ? '' : current)
          setSearch(current => current === search ? '' : current)
        })
      }
    }}>
      <InputGroup>
        <InputGroupTextarea aria-label="描述磁贴" maxLength={1000} value={text} onChange={event => setText(event.target.value)}
          placeholder="例如，600519 近 90 天 K 线，4×2" className="max-h-40 min-h-20"
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (!event.repeat) event.currentTarget.form?.requestSubmit()
            }
          }} />
        <InputGroupAddon align="block-end" className="flex-wrap">
          <InputGroupButton type="submit" size="sm" variant="default" className="ml-auto" focusableWhenDisabled disabled={pending || !text.trim()}>
            {generating ? <Spinner data-icon="inline-start" /> : <Sparkles data-icon="inline-start" />}生成
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2"><h3 className="text-sm font-medium">我的磁贴</h3><Badge variant="secondary">{saved.length} 张</Badge></div>
      <p className="text-xs leading-5 text-muted-foreground">{saved.length
        ? '放到看板后按默认数据源刷新，对话保留原始快照。'
        : '生成的磁贴和从对话收藏的内容都会先放在这里。'}</p>
      {(saved.length > 4 || search) && <InputGroup>
        <InputGroupInput aria-label="搜索我的磁贴" placeholder="名称、指标或证券代码" value={search}
          onChange={event => setSearch(event.target.value)} onKeyDown={event => {
            if (event.key === 'Escape' && search && !event.nativeEvent.isComposing) {
              event.preventDefault()
              setSearch('')
            }
          }} />
        <InputGroupAddon><Search /></InputGroupAddon>
        {search && <InputGroupAddon align="inline-end"><InputGroupButton aria-label="清除搜索" onClick={() => setSearch('')}><X /></InputGroupButton></InputGroupAddon>}
      </InputGroup>}
      {visible.length > 0 ? <ul>{visible.map(tile => entry(tile,tile))}</ul>
        : search && <p className="text-xs text-muted-foreground">没有匹配的磁贴</p>}
    </section>
    {available.length > 0 && <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">常用预设</h3>
      <ul>{available.map(tile => entry(tile))}</ul>
    </section>}
  </aside>
}
