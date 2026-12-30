import { useEffect, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { Ellipsis, Expand, GripVertical, Inbox, LayoutGrid, PanelRight, Redo2, RefreshCw, Undo2, X } from 'lucide-react'
import type { BoardTile } from '@stockllm/contracts'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { ConfirmAction, QueryState } from '@/components/management/Management'
import { drawerMatch, fits, freePosition, sameTile, tileLabel, type EditableTile } from '@/components/widgets/catalog'
import { TileDrawer } from '@/components/widgets/TileDrawer'
import { TileEditor } from '@/components/widgets/TileEditor'
import { useWidgetRefresh, WidgetContent, WidgetRefresh } from '@/components/widgets/WidgetContent'
import { WidgetDetail } from '@/components/widgets/WidgetDetail'
import { tileId, useBoard, useChangeBoard, type TileChange } from '@/components/widgets/use-board'

type Position = NonNullable<BoardTile['position']>
type Placed = BoardTile & {position:Position}
type LayoutHistory = {past:TileChange[];future:TileChange[]}
type TileDialog = {kind:'edit';tile:EditableTile} | {kind:'detail'|'remove';tile:BoardTile}

function gridStyle(tile:Pick<BoardTile,'width'|'height'>, position:Position) {
  return {gridColumn:`${position.col+1} / span ${tile.width}`,gridRow:`${position.row+1} / span ${tile.height}`}
}

type TileActionsProps = {tile:BoardTile;pending:boolean;onInspect:() => void;onReturn:() => void}

function TileActions({tile,pending,onInspect,onReturn}:TileActionsProps) {
  const label = tileLabel(tile)
  if (tile.width === 1) return <TileMenu tile={tile} pending={pending} onInspect={onInspect} onReturn={onReturn} />
  return <>
    <WidgetRefresh tile={tile} />
    <Button size="icon-xs" variant="ghost" aria-label={`展开${label}`} title="查看详情与提问"
      disabled={pending} onClick={onInspect}><Expand /></Button>
    <Button size="icon-xs" variant="ghost" aria-label={`收回${label}`} title="收回抽屉"
      disabled={pending} onClick={onReturn}><Inbox /></Button>
  </>
}

function TileMenu({tile,pending,onInspect,onReturn}:TileActionsProps) {
  const {refreshing,refresh} = useWidgetRefresh(tile.spec)
  return <Menu.Root>
    <Menu.Trigger disabled={pending} render={<Button size="icon-xs" variant="ghost" aria-label={`${tileLabel(tile)}操作`} />}>
      {refreshing ? <Spinner /> : <Ellipsis />}
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner align="end" sideOffset={4} className="z-50">
        <Menu.Popup className="min-w-32 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none *:flex *:items-center *:gap-2 *:rounded-md *:px-2 *:py-1.5 *:outline-none *:data-highlighted:bg-accent *:data-disabled:opacity-50 [&_svg]:size-4">
          <Menu.Item disabled={refreshing} onClick={refresh}><RefreshCw />刷新数据</Menu.Item>
          <Menu.Item onClick={onInspect}><Expand />查看详情</Menu.Item>
          <Menu.Item onClick={onReturn}><Inbox />收回抽屉</Menu.Item>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
}

export function BoardPage({menu}:{menu:ReactNode}) {
  const client = useQueryClient()
  const board = useBoard()
  const save = useChangeBoard()
  const refreshing = useIsFetching({queryKey:['widget-data']}) > 0 || board.isFetching
  const narrow = useIsMobile()
  const grid = useRef<HTMLDivElement>(null)
  const drawerToggle = useRef<HTMLButtonElement>(null)
  const drawerPanel = useRef<HTMLDivElement>(null)
  const [reveal,setReveal] = useState<string>()
  const grab = useRef(0)
  const [drawer,setDrawer] = useState(() => !window.matchMedia('(max-width: 767px)').matches)
  const [dialog,setDialog] = useState<TileDialog>()
  const [{past,future},setHistory] = useState<LayoutHistory>({past:[],future:[]})
  const [dragging,setDragging] = useState<EditableTile>()
  const [target,setTarget] = useState<Position>()
  const [resizing,setResizing] = useState<{original:Placed;preview:Placed}>()
  const [notice,setNotice] = useState('')
  const tiles = board.data?.tiles ?? []
  const drawerOpen = drawer && Boolean(board.data)
  const stale = Boolean(dialog?.tile.id && !sameTile(dialog.tile,tiles.find(tile => tile.id === dialog.tile.id)))
  const moving = dragging ?? resizing?.original
  const placed = tiles.filter((tile):tile is Placed => tile.position !== null)
  const rows = Math.min(100,Math.max(4,...placed.map(tile => tile.position.row+tile.height+2),
    (target?.row ?? 0)+(dragging?.height ?? 0)+1,resizing ? resizing.preview.position.row+resizing.preview.height+1 : 0))
  const preview = resizing?.preview ?? (dragging && target ? {...dragging,position:target} : undefined)
  const valid = preview && fits(tiles,preview,preview.position.col,preview.position.row)

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''),4000)
    return () => window.clearTimeout(timeout)
  },[notice])

  useEffect(() => {
    if (!reveal || save.pending) return
    const card = grid.current?.querySelector(`[data-tile-id="${reveal}"]`)
    card?.scrollIntoView({block:'nearest',inline:'nearest'})
    if (narrow) card?.querySelector('button')?.focus({preventScroll:true})
    setReveal(undefined)
  },[reveal,narrow,save.pending])

  useEffect(() => {
    if (drawerOpen && narrow) drawerPanel.current?.querySelector('button')?.focus()
  },[drawerOpen,narrow])

  useEffect(() => {
    if (!moving?.id || sameTile(moving,board.data?.tiles.find(tile => tile.id === moving.id))) return
    setDragging(undefined)
    setTarget(undefined)
    setResizing(undefined)
    setNotice('磁贴已被修改或删除，本次调整已取消。')
  },[moving,board.data])

  function closeDrawer() {
    setDrawer(false)
    drawerToggle.current?.focus()
  }

  function open(next:TileDialog) {
    if (save.pending) return
    save.reset()
    setNotice('')
    setDialog(next)
  }

  function closeDialog() {
    save.reset()
    setDialog(undefined)
  }

  function change(edit:TileChange,message = '',action:'edit'|'undo'|'redo'='edit') {
    if (!board.data || save.pending) return
    const {before,after} = edit
    if (sameTile(before,after)) return closeDialog()
    setNotice('')
    save.mutate(edit,{onSuccess:() => {
      const reverse:TileChange = before
        ? {before:after,after:before,index:tiles.findIndex(tile => tile.id === before.id)}
        : {before:after}
      setHistory(action === 'undo'
        ? {past:past.slice(0,-1),future:[...future,reverse]}
        : {past:[...past.slice(-19),reverse],future:action === 'redo' ? future.slice(0,-1) : []})
      setDialog(undefined)
      setNotice(message)
      if (after?.position) {
        if (narrow) setDrawer(false)
        setReveal(after.id)
      } else if (after) setDrawer(true)
    }})
  }

  function saveDraft(tile:EditableTile) {
    if (dialog?.tile.id && !stale) {
      change({before:dialog.tile,after:{...tile,id:dialog.tile.id}},'已更新磁贴')
    } else if (drawerMatch(tiles,tile)) {
      closeDialog()
      setDrawer(true)
      setNotice('抽屉中已有相同配置的磁贴。')
    } else {
      change({after:{...tile,id:crypto.randomUUID(),position:null}},'已存入抽屉')
    }
  }

  function place(tile:EditableTile,position = freePosition(tiles,tile)) {
    if (!position || !fits(tiles,tile,position.col,position.row)) {
      setNotice('这片位置放不下，请换个空位或调整磁贴尺寸。')
      return
    }
    change({before:tile.id ? tile : undefined,after:{...tile,id:tile.id ?? crypto.randomUUID(),position}})
  }

  function putBack(tile:BoardTile) {
    change({before:tile,after:{...tile,position:null}},'已收回抽屉')
  }

  function start(event:DragEvent,tile:EditableTile) {
    save.reset()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain',tile.id ?? tile.spec.kind)
    const rect = grid.current!.getBoundingClientRect()
    grab.current = tile.position ? Math.floor((event.clientX-rect.left+6)/((rect.width+12)/6))-tile.position.col : 0
    setDragging(tile)
    setNotice('')
  }

  function end() {
    setDragging(undefined)
    setTarget(undefined)
  }

  function destination(event:DragEvent,tile:EditableTile) {
    const rect = grid.current!.getBoundingClientRect()
    const step = (rect.width+12)/6
    const col = Math.floor((event.clientX-rect.left+6)/step)-grab.current
    const row = Math.floor((event.clientY-rect.top+6)/180)
    return {col:Math.max(0,Math.min(6-tile.width,col)),row:Math.max(0,Math.min(100-tile.height,row))}
  }

  function resize(event:PointerEvent<HTMLButtonElement>,tile:Placed) {
    const rect = grid.current!.getBoundingClientRect()
    const {col,row} = tile.position
    const width = Math.round((event.clientX-rect.left+12)/((rect.width+12)/6))-col
    const height = Math.round((event.clientY-rect.top+12)/180)-row
    return {...tile,width:Math.max(1,Math.min(6-col,width)),height:Math.max(1,Math.min(4,100-row,height))}
  }

  function generate(prompt:string,done:() => void) {
    setNotice('')
    save.mutate({prompt,data_mode:'live'},{onSuccess:() => {
      done()
      setNotice('磁贴已在抽屉中，相同配置会自动复用。')
    }})
  }

  function replay(action:'undo'|'redo') {
    const edit = (action === 'undo' ? past : future).at(-1)
    if (!edit || save.pending) return
    const id = tileId(edit)
    if (!sameTile(tiles.find(tile => tile.id === id),edit.before)) {
      const other = (entry:TileChange) => tileId(entry) !== id
      setHistory({past:past.filter(other),future:future.filter(other)})
      save.reset()
      setNotice('磁贴已在其他窗口变更，已跳过它的历史记录。')
      return
    }
    change(edit,action === 'undo' ? '已撤销' : '已重做',action)
  }

  useEffect(() => {
    function shortcut(event:KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || dialog || dragging || resizing) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('[role="dialog"],[role="alertdialog"],[role="menu"]')) return
      if (event.key === 'Escape' && drawerOpen) {
        closeDrawer()
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea,select'))) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      event.preventDefault()
      if (event.repeat || save.pending) return
      replay(key === 'y' || event.shiftKey ? 'redo' : 'undo')
    }
    window.addEventListener('keydown',shortcut)
    return () => window.removeEventListener('keydown',shortcut)
  })

  return <>
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-4">
      {menu}
      <h1 className="mr-auto truncate text-sm font-medium">自由看板</h1>
      {save.pending && <Spinner />}
      <Button size="icon-sm" variant="ghost" aria-label="撤销布局" title="撤销布局 (Ctrl+Z)" aria-keyshortcuts="Control+Z Meta+Z"
        disabled={!past.length || save.pending} onClick={() => replay('undo')}><Undo2 /></Button>
      <Button size="icon-sm" variant="ghost" aria-label="重做布局" title="重做布局 (Ctrl+Shift+Z)" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        disabled={!future.length || save.pending} onClick={() => replay('redo')}><Redo2 /></Button>
      <Button size="icon-sm" variant="ghost" aria-label="刷新看板" title="刷新看板" disabled={refreshing || save.pending}
        onClick={() => {
          void board.refetch()
          void client.invalidateQueries({queryKey:['widget-data']})
        }}>{refreshing ? <Spinner /> : <RefreshCw />}</Button>
      <Button ref={drawerToggle} size="sm" variant="outline" aria-label="磁贴抽屉" aria-controls="tile-drawer"
        disabled={!board.data} aria-expanded={drawerOpen} onClick={() => setDrawer(!drawer)}>
        <PanelRight data-icon="inline-start" /><span className="max-sm:sr-only">磁贴抽屉</span>
      </Button>
    </header>
    {(board.isPending || board.error) && <div className="px-4 pt-4"><QueryState query={board} /></div>}
    <div className="relative flex min-h-0 flex-1">
      {(notice || save.error) && !dialog && <Alert role={save.error ? 'alert' : 'status'} variant={save.error ? 'destructive' : 'default'}
        className="absolute inset-x-3 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-2 shadow-md">
        <AlertDescription>{save.error?.message ?? notice}</AlertDescription>
        <Button variant="ghost" size="icon-xs" aria-label="关闭提示" onClick={() => { setNotice(''); save.reset() }}><X /></Button>
      </Alert>}
      <div inert={narrow && drawerOpen} className="min-w-0 flex-1 overflow-auto p-4">
        {board.data && <div ref={grid} aria-label="看板网格"
          className={cn('relative grid grid-cols-6 auto-rows-[168px] gap-3',(placed.length > 0 || dragging) && 'min-w-[648px]',dragging && '*:pointer-events-none')}
          onDragOver={event => {
            if (!dragging) return
            event.preventDefault()
            const next = destination(event,dragging)
            if (target?.col !== next.col || target.row !== next.row) setTarget(next)
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(undefined)
          }}
          onDrop={event => {
            if (!dragging) return
            event.preventDefault()
            place(dragging,destination(event,dragging))
            end()
          }}>
          {Array.from({length:rows*6},(_,index) => <div aria-hidden key={index}
            style={{gridColumn:index%6+1,gridRow:Math.floor(index/6)+1}}
            className={cn('pointer-events-none rounded-xl',dragging || resizing ? 'border border-dashed border-border' : 'bg-muted/20')} />)}
          {!placed.length && !dragging && <Empty className="absolute inset-x-0 top-24 mx-auto max-w-sm bg-background">
            <EmptyHeader>
              <EmptyMedia variant="icon"><LayoutGrid /></EmptyMedia>
              <EmptyTitle>把关注的内容放在一起</EmptyTitle>
              <EmptyDescription>{narrow ? '在抽屉中点击磁贴即可放置。点击磁贴标题可调整位置和尺寸。'
                : '从抽屉拖入磁贴，或点击放到第一个空位。拖动标题可移动，拖动右下角可调整尺寸。'}</EmptyDescription>
            </EmptyHeader>
            {!drawerOpen && <Button variant="outline" onClick={() => setDrawer(true)}>打开磁贴抽屉</Button>}
          </Empty>}
          {placed.map(tile => {
            const label = tileLabel(tile)
            return <Card key={tile.id} data-tile-id={tile.id} size="sm" style={gridStyle(tile,tile.position)}
              className={cn('relative min-h-0 min-w-0 gap-1 py-2',tile.width === 1 ? 'px-1.5' : 'px-3',dragging?.id === tile.id && 'opacity-40')}>
              <div className="flex min-w-0 shrink-0 items-center gap-1">
                <button type="button" draggable={!save.pending} disabled={save.pending} onDragStart={event => start(event,tile)}
                  onDragEnd={end} title={`${label} · ${tile.width} × ${tile.height} · 拖动或点击编辑`}
                  aria-label={`移动或编辑${label}`} onClick={() => open({kind:'edit',tile})}
                  className="flex min-w-0 flex-1 cursor-grab items-center gap-1 text-left active:cursor-grabbing">
                  {tile.width > 1 && <GripVertical className="size-4 shrink-0 text-muted-foreground" />}
                  <span className={cn('truncate font-medium',tile.width === 1 ? 'text-xs' : 'text-sm')}>
                    {tile.width === 1 && !tile.title && tile.spec.codes.length === 1 ? tile.spec.codes[0] : label}
                  </span>
                </button>
                <TileActions tile={tile} pending={save.pending} onInspect={() => open({kind:'detail',tile})} onReturn={() => putBack(tile)} />
              </div>
              <WidgetContent tile={tile} />
              <button type="button" className="absolute right-0 bottom-0 grid size-6 touch-none cursor-nwse-resize place-items-center rounded-md text-muted-foreground/60 transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:text-foreground"
                aria-label={`调整${label}尺寸`} title="拖动调整尺寸，按回车编辑" disabled={save.pending}
                onClick={event => { if (event.detail === 0) open({kind:'edit',tile}) }}
                onPointerDown={event => {
                  if (!event.isPrimary || event.button !== 0) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  save.reset()
                  setResizing({original:tile,preview:tile})
                  setNotice('')
                }}
                onPointerMove={event => {
                  if (resizing && event.currentTarget.hasPointerCapture(event.pointerId)) {
                    setResizing({...resizing,preview:resize(event,resizing.original)})
                  }
                }}
                onPointerUp={event => {
                  if (!resizing || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                  setResizing(undefined)
                  change({before:resizing.original,after:resize(event,resizing.original)})
                }}
                onLostPointerCapture={() => setResizing(undefined)}>
                <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M2 10 10 2M7 10l3-3" />
                </svg>
              </button>
            </Card>
          })}
          {preview && <div aria-hidden style={gridStyle(preview,preview.position)} className={cn(
            'pointer-events-none relative flex items-center justify-center rounded-xl border-2',
            valid ? 'border-primary bg-primary/10' : 'border-destructive bg-destructive/10',
          )}><span className="rounded-md bg-background px-2 py-1 text-xs shadow-sm">
            {valid ? `${preview.width} × ${preview.height}` : '位置已占用'}
          </span></div>}
        </div>}
      </div>
      <div id="tile-drawer" ref={drawerPanel} hidden={!drawerOpen} className={cn('max-md:absolute max-md:inset-0 max-md:z-10 max-md:bg-background',
        dragging?.position && 'relative *:pointer-events-none')}
        onDragOver={event => { if (dragging?.position) event.preventDefault() }}
        onDrop={event => {
          if (!dragging?.position) return
          event.preventDefault()
          putBack(dragging)
          end()
        }}>
        <TileDrawer tiles={tiles} pending={!board.data || save.pending} generating={save.generating}
          onClose={closeDrawer} onGenerate={generate} onEdit={tile => open({kind:'edit',tile})}
          onRemove={tile => open({kind:'remove',tile})} onInspect={tile => open({kind:'detail',tile})}
          onPlace={place} onDrag={narrow ? undefined : start} onEnd={end} />
        {dragging?.position && <div className="absolute inset-2 flex items-center justify-center rounded-xl border border-dashed bg-background/90 text-sm">
          <Inbox className="mr-2 size-4" />松开收回抽屉
        </div>}
      </div>
    </div>
    {dialog?.kind === 'detail' && <WidgetDetail tile={dialog.tile} stale={stale} pending={save.pending} error={save.error}
      onClose={closeDialog} onSave={saveDraft} />}
    {dialog?.kind === 'edit' && <TileEditor tile={dialog.tile} tiles={tiles} stale={stale} pending={save.pending} error={save.error}
      onClose={closeDialog} onSave={saveDraft} />}
    {dialog?.kind === 'remove' && <ConfirmAction title={stale ? '磁贴已变更' : '删除磁贴？'}
      description={stale ? '这张磁贴已被修改或删除。请关闭后核对最新内容。' : `将从抽屉移除“${tileLabel(dialog.tile)}”，原研究对话仍保留。`}
      action={stale ? '关闭' : '删除磁贴'} destructive={!stale} pending={save.pending} error={save.error} onCancel={closeDialog}
      onConfirm={stale ? closeDialog : () => change({before:dialog.tile})} />}
  </>
}
