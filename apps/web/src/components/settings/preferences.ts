import { useMutation, useQueryClient } from '@tanstack/react-query'
import { request } from '@/api'
import type { Preferences } from '@stockllm/contracts'

export type PreferenceInput = Omit<Preferences, 'key_configured' | 'key_source' | 'embedding_configured'> & {
  api_key?: string
  key_action?: 'memory' | 'file' | 'clear'
}

export function validEndpoint(address: string) {
  try {
    const url = new URL(address)
    if (url.username || url.password || url.hash || url.search) return false
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  } catch {
    return false
  }
}

export function useSavePreferences(saved: Preferences, draft: Partial<PreferenceInput>, done: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => {
      const input: PreferenceInput = {
        model: saved.model, base_url: saved.base_url, mcp: saved.mcp,
        use_memory: saved.use_memory ?? false, use_knowledge: saved.use_knowledge ?? false, ...draft,
      }
      return request<Preferences>('/api/v1/preferences', { method: 'PUT', body: JSON.stringify(input) })
    },
    onSuccess: (data) => {
      client.setQueryData(['preferences'], data)
      void client.invalidateQueries({queryKey:['stocks']})
      done()
    },
    gcTime: 0,
  })
}
