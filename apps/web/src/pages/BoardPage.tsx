import { useEffect, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from 'react'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { Expand, GripVertical, Inbox, LayoutGrid, PanelRight, Redo2, RefreshCw, Scaling, Undo2, X } from 'lucide-react'
import type { BoardTile, Mode } from '@stockllm/contracts'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { ConfirmAction, QueryState } from '@/components/management/Management'
import { fits, freePosition, tileLabel } from '@/components/widgets/catalog'
import { TileDrawer } from '@/components/widgets/TileDrawer'
import { TileEditor } from '@/components/widgets/TileEditor'
import { WidgetContent } from '@/components/widgets/WidgetContent'
import { WidgetDetail } from '@/components/widgets/WidgetDetail'
import { useBoard, useChangeBoard } from '@/components/widgets/use-board'

type Position = NonNullable<BoardTile['position']>
type Placed = BoardTile & {position:Position}
type LayoutHistory = {revision:number;past:BoardTile[][];future:BoardTile[][]}

function gridStyle(tile:BoardTile, position:Position) {
  return {gridColumn:`${position.col+1} / span ${tile.width}`,gridRow:`${position.row+1} / span ${tile.height}`}
}

export function BoardPage({menu}:{menu:ReactNode}) {
  const client = useQueryClient()
  const board = useBoard()
  const save = useChangeBoard()
  const refreshing = useIsFetching({queryKey:['widget-data']}) > 0
  const narrow = useIsMobile()
  const grid = useRef<HTMLDivElement>(null)
  const reveal = useRef<string | null>(null)
  const grab = useRef(0)
  const [drawer,setDrawer] = useState(() => !window.matchMedia('(max-width: 767px)').matches)
  const [editing,setEditing] = useState<BoardTile>()
  const [detail,setDetail] = useState<BoardTile>()
  const [history,setHistory] = useState<LayoutHistory>()
  const [removing,setRemoving] = useState<BoardTile>()
  const [dragging,setDragging] = useState<BoardTile>()
  const [target,setTarget] = useState<Position>()
  const [resizing,setResizing] = useState<Placed>()
  const [notice,setNotice] = useState('')
  const tiles = board.data?.tiles ?? []
  const {past,future} = history && history.revision === board.data?.revision ? history : {past:[],future:[]}
  const placed = tiles.filter((tile):tile is Placed => tile.position !== null)
  const rows = Math.min(100,Math.max(4,...placed.map(tile => tile.position.row+tile.height+2),
    (target?.row ?? 0)+(dragging?.height ?? 0)+1,resizing ? resizing.position.row+resizing.height+1 : 0))
  const preview = resizing ?? (dragging && target ? {...dragging,position:target} : undefined)
  const valid = preview && fits(tiles,preview,preview.position.col,preview.position.row)

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''),4000)
    return () => window.clearTimeout(timeout)
  },[notice])

  useEffect(() => {
    if (!reveal.current) return
    grid.current?.querySelector(`[data-tile-id="${reveal.current}"]`)?.scrollIntoView({block:'nearest',inline:'nearest'})
    reveal.current = null
  },[board.data])

  function change(next:BoardTile[],message = '',showTile?:string,action:'edit'|'undo'|'redo'='edit') {
    if (!board.data || save.isPending) return
    setNotice('')
    reveal.current = showTile ?? null
    save.mutate({revision:board.data.revision,tiles:next},{onSuccess:saved => {
      setHistory({
        revision:saved.revision,
        past:action === 'undo' ? past.slice(0,-1) : [...past.slice(-19),tiles],
        future:action === 'undo' ? [...future,tiles] : action === 'redo' ? future.slice(0,-1) : [],
      })
      setEditing(undefined)
      setDetail(undefined)
      setRemoving(undefined)
      setNotice(message)
    },onError:() => { reveal.current = null }})
  }

  function update(tile:BoardTile,message?:string) {
    const next = tiles.some(item => item.id === tile.id)
      ? tiles.map(item => item.id === tile.id ? tile : item) : [...tiles,tile]
    change(next,message,tile.position ? tile.id : undefined)
  }

  function inspect(tile:BoardTile) {
    save.reset()
    setDetail(tile)
  }

  function place(tile:BoardTile,position = freePosition(tiles,tile)) {
    if (!position || !fits(tiles,tile,position.col,position.row)) {
      setNotice('这片位置放不下，请换个空位或调整磁贴尺寸。')
      return
    }
    if (narrow) setDrawer(false)
    update({...tile,position})
  }

  function putBack(tile:BoardTile) {
    setDrawer(true)
    update({...tile,position:null},'已收回抽屉')
  }

  function start(event:DragEvent,tile:BoardTile) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain',tile.id)
    const rect = grid.current!.getBoundingClientRect()
    grab.current = tile.position ? Math.floor((event.clientX-rect.left+6)/((rect.width+12)/6))-tile.position.col : 0
    setDragging(tile)
    setNotice('')
  }

  function end() {
    setDragging(undefined)
    setTarget(undefined)
  }

  function destination(event:DragEvent,tile:BoardTile) {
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

  function generate(prompt:string,data_mode:Mode) {
    setNotice('')
    save.mutate({prompt,data_mode},{onSuccess:next => {
      setNotice(`已生成 ${next.tiles.length-tiles.length} 张磁贴，放在抽屉中。`)
    }})
  }

  return <>
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      {menu}
      <h1 className="mr-auto truncate text-sm font-medium">自由看板</h1>
      {save.isPending && <Spinner />}
      <Button size="icon-sm" variant="ghost" aria-label="撤销布局" title="撤销布局" disabled={!past.length || save.isPending}
        onClick={() => change(past[past.length-1],'已撤销',undefined,'undo')}><Undo2 /></Button>
      <Button size="icon-sm" variant="ghost" aria-label="重做布局" title="重做布局" disabled={!future.length || save.isPending}
        onClick={() => change(future[future.length-1],'已重做',undefined,'redo')}><Redo2 /></Button>
      <Button size="icon-sm" variant="ghost" aria-label="刷新看板" title="刷新看板" disabled={!placed.length || refreshing}
        onClick={() => void client.invalidateQueries({queryKey:['widget-data']})}>{refreshing ? <Spinner /> : <RefreshCw />}</Button>
      <Button size="sm" variant="outline" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
        <PanelRight data-icon="inline-start" />磁贴抽屉
      </Button>
    </header>
    <div className="relative flex min-h-0 flex-1">
      {(notice || save.error) && !detail && !removing && !editing && <Alert role="status" variant={save.error ? 'destructive' : 'default'}
        className="absolute inset-x-3 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-2 shadow-md">
        <AlertDescription>{save.error?.message ?? notice}</AlertDescription>
        <Button variant="ghost" size="icon-xs" aria-label="关闭提示" onClick={() => { setNotice(''); save.reset() }}><X /></Button>
      </Alert>}
      <div className="min-w-0 flex-1 overflow-auto p-4">
        <QueryState query={board} />
        {board.data && <div ref={grid} aria-label="看板网格"
          className={cn('relative grid min-w-[648px] grid-cols-6 auto-rows-[168px] gap-3',dragging && '*:pointer-events-none')}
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
              <EmptyDescription>从抽屉拖入磁贴，或点击放到第一个空位。拖动标题可移动，拖动右下角可调整尺寸。</EmptyDescription>
            </EmptyHeader>
            {!drawer && <Button variant="outline" onClick={() => setDrawer(true)}>打开磁贴抽屉</Button>}
          </Empty>}
          {placed.map(tile => {
            const label = tileLabel(tile)
            return <Card key={tile.id} data-tile-id={tile.id} size="sm" style={gridStyle(tile,tile.position)}
              className={cn('relative min-h-0 min-w-0 gap-1 py-2',tile.width === 1 ? 'px-1.5' : 'px-3',dragging?.id === tile.id && 'opacity-40')}>
              <div className="flex min-w-0 shrink-0 items-center gap-1">
                <button type="button" draggable={!save.isPending} disabled={save.isPending} onDragStart={event => start(event,tile)}
                  onDragEnd={end} title={`${label} · ${tile.width} × ${tile.height} · 拖动或点击编辑`}
                  aria-label={`移动或编辑${label}`} onClick={() => setEditing(tile)}
                  className="flex min-w-0 flex-1 cursor-grab items-center gap-1 text-left active:cursor-grabbing">
                  {tile.width > 1 && <GripVertical className="size-4 shrink-0 text-muted-foreground" />}
                  <span className={cn('truncate font-medium',tile.width === 1 ? 'text-xs' : 'text-sm')}>
                    {tile.width === 1 && !tile.title && tile.spec.codes.length === 1 ? tile.spec.codes[0] : label}
                  </span>
                </button>
                {tile.width > 1 && <Button size="icon-xs" variant="ghost" aria-label={`展开${label}`} title="查看详情与提问"
                  disabled={save.isPending} onClick={() => inspect(tile)}><Expand /></Button>}
                <Button size="icon-xs" variant="ghost" aria-label={`收回${label}`} title="收回抽屉"
                  disabled={save.isPending} onClick={() => putBack(tile)}><Inbox /></Button>
              </div>
              <WidgetContent tile={tile} onInspect={tile.width === 1 ? () => inspect(tile) : undefined} />
              <button type="button" className="absolute right-0 bottom-0 flex size-5 touch-none cursor-nwse-resize items-end justify-end text-muted-foreground hover:text-foreground"
                aria-label={`调整${label}尺寸`} title="拖动调整尺寸，按回车编辑" disabled={save.isPending}
                onClick={event => { if (event.detail === 0) setEditing(tile) }}
                onPointerDown={event => {
                  if (!event.isPrimary || event.button !== 0) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setResizing(tile)
                  setNotice('')
                }}
                onPointerMove={event => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) setResizing(resize(event,tile))
                }}
                onPointerUp={event => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                  const next = resize(event,tile)
                  if (tile.width !== next.width || tile.height !== next.height) place(next,tile.position)
                }}
                onLostPointerCapture={() => setResizing(undefined)}>
                <Scaling className="size-3.5 rotate-90" />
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
      <div hidden={!drawer} className={cn('max-md:absolute max-md:inset-0 max-md:z-10 max-md:bg-background',
        dragging?.position && 'relative *:pointer-events-none')}
        onDragOver={event => { if (dragging?.position) event.preventDefault() }}
        onDrop={event => {
          if (!dragging?.position) return
          event.preventDefault()
          putBack(dragging)
          end()
        }}>
        <TileDrawer tiles={tiles} pending={!board.data || save.isPending} generating={save.isPending && 'prompt' in save.variables}
          onClose={() => setDrawer(false)} onGenerate={generate} onEdit={setEditing} onRemove={setRemoving} onInspect={inspect}
          onPlace={place} onDrag={start} onEnd={end} />
        {dragging?.position && <div className="absolute inset-2 flex items-center justify-center rounded-xl border border-dashed bg-background/90 text-sm">
          <Inbox className="mr-2 size-4" />松开收回抽屉
        </div>}
      </div>
    </div>
    {detail && <WidgetDetail tile={detail} pending={save.isPending} error={save.error}
      onClose={() => setDetail(undefined)} onSave={tile => update(tile,'已更新磁贴')} />}
    {editing && <TileEditor tile={editing} tiles={tiles} pending={save.isPending} error={save.error}
      onClose={() => setEditing(undefined)} onSave={tile => update(tile)} />}
    {removing && <ConfirmAction title="删除磁贴？" description={`将从抽屉移除“${tileLabel(removing)}”，原研究对话仍保留。`}
      action="删除磁贴" destructive pending={save.isPending} error={save.error} onCancel={() => setRemoving(undefined)}
      onConfirm={() => change(tiles.filter(tile => tile.id !== removing.id))} />}
  </>
}
