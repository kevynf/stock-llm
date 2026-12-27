import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Board, BoardTile, Mode, TileDraft } from '@stockllm/contracts'
import { request } from '@/api'
import { fits, sameTile } from './catalog'

const boardKey = ['board']

export function useBoard() {
  return useQuery({
    queryKey:boardKey,queryFn:({signal}) => request<Board>('/api/v1/board',{signal}),
    staleTime:0,refetchOnWindowFocus:true,retry:false,networkMode:'always',
  })
}

export type TileChange = ({before:BoardTile;after?:BoardTile} | {before?:undefined;after:BoardTile}) & {index?:number}
type Change = {tile:TileDraft} | {prompt:string;data_mode:Mode} | TileChange

export function tileId(change:TileChange) {
  return change.before ? change.before.id : change.after.id
}

function layout(board:Board | undefined,change:TileChange) {
  if (!board) throw new Error('请先重新加载看板。')
  const {before,after,index} = change
  const id = tileId(change)
  const tiles = board.tiles.slice()
  const current = tiles.findIndex(tile => tile.id === id)
  if (!sameTile(tiles[current],before)) throw new Error('磁贴已被修改或删除，请核对最新内容后再操作。')
  if (after?.position && !fits(tiles,after,after.position.col,after.position.row)) {
    throw new Error('该位置已被占用或超出看板范围，请换个位置。')
  }
  if (!after) tiles.splice(current,1)
  else if (current < 0) tiles.splice(index ?? tiles.length,0,after)
  else tiles[current] = after
  return {revision:board.revision,tiles}
}

export function useChangeBoard(tile?:TileDraft) {
  const client = useQueryClient()
  const mutationKey = tile ? [...boardKey,tile] : boardKey
  const filters = {mutationKey,exact:Boolean(tile)}
  const pending = useIsMutating(filters) > 0

  async function submit(change:Change,retry:boolean):Promise<Board> {
    const edit = 'tile' in change || 'prompt' in change ? undefined : change
    const next = edit && layout(client.getQueryData<Board>(boardKey),edit)
    try {
      return await request<Board>(next ? '/api/v1/board' : '/api/v1/board/tiles',{
        method:next ? 'PUT' : 'POST',body:JSON.stringify(next ?? change),
      },55000)
    } catch (error) {
      await client.invalidateQueries({queryKey:boardKey})
      const latest = client.getQueryState<Board>(boardKey)
      if (!next || !edit?.after || latest?.status !== 'success' || !latest.data || latest.data.revision <= next.revision) throw error
      const current = latest.data.tiles.find(item => item.id === tileId(edit))
      if (sameTile(current,edit.after)) return latest.data
      if (!retry || !edit.before || !sameTile(current,edit.before)) throw error
      return submit(edit,false)
    }
  }

  const save = useMutation({
    mutationKey,
    mutationFn:(change:Change) => submit(change,true),
    onSuccess:async board => {
      await client.cancelQueries({queryKey:boardKey})
      client.setQueryData<Board>(boardKey,current => current && current.revision > board.revision ? current : board)
    },
    retry:false,networkMode:'always',
  })
  return {
    pending,error:save.error,isSuccess:save.isSuccess,
    reset() {
      if (save.error && !client.isMutating(filters)) save.reset()
    },
    generating:save.isPending && 'prompt' in save.variables,
    mutate(...args:Parameters<typeof save.mutate>) {
      if (!client.isMutating(filters)) save.mutate(...args)
    },
  }
}
