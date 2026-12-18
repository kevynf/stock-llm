import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Board, BoardTile, Mode, TileDraft } from '@stockllm/contracts'
import { request } from '@/api'

const boardKey = ['board']

export function useBoard() {
  return useQuery({queryKey:boardKey,queryFn:({signal}) => request<Board>('/api/v1/board',{signal}),staleTime:0})
}

type Change = {tile:TileDraft} | {prompt:string;data_mode:Mode} | {revision:number;tiles:BoardTile[]}

export function useChangeBoard() {
  const client = useQueryClient()
  return useMutation({
    mutationFn:async (change:Change) => {
      const layout = 'revision' in change
      return request<Board>(layout ? '/api/v1/board' : '/api/v1/board/tiles',{
        method:layout ? 'PUT' : 'POST',body:JSON.stringify(change),
      },55000)
    },
    onSuccess:async board => {
      await client.cancelQueries({queryKey:boardKey})
      client.setQueryData<Board>(boardKey,current => current && current.revision > board.revision ? current : board)
    },
    onError:() => void client.invalidateQueries({queryKey:boardKey}),
    retry:false,
  })
}
