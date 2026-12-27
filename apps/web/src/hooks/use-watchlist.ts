import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { WatchItem } from '@stockllm/contracts'
import { request } from '@/api'

export function useWatchlist(enabled = true) {
  return useQuery({
    queryKey: ['watchlist'],
    queryFn: ({ signal }) => request<WatchItem[]>('/api/v1/watchlist', { signal }),
    enabled,
  })
}

function useWatchlistRefresh() {
  const client = useQueryClient()
  return () => Promise.all([
    client.invalidateQueries({ queryKey: ['watchlist'] }),
    client.invalidateQueries({ queryKey: ['widget-data', { kind: 'watchlist' }] }),
  ])
}

export function useSaveStock() {
  const refresh = useWatchlistRefresh()
  return useMutation({
    mutationFn: (stock: Partial<WatchItem> & { code: string }) => request<WatchItem>('/api/v1/watchlist', {
      method: 'POST', body: JSON.stringify(stock),
    }),
    onSuccess: refresh,
  })
}

export function useRemoveStock() {
  const refresh = useWatchlistRefresh()
  return useMutation({
    mutationFn: (code: string) => request<void>(`/api/v1/watchlist/${code}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
}
