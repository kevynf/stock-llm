import { useQuery } from '@tanstack/react-query'
import type { Preferences, Skill } from '@stockllm/contracts'
import { request } from '@/api'

export function usePreferences() {
  return useQuery({
    queryKey: ['preferences'],
    queryFn: ({ signal }) => request<Preferences>('/api/v1/preferences', { signal }),
  })
}

export function useSkills() {
  return useQuery({
    queryKey: ['skills'],
    queryFn: ({ signal }) => request<Skill[]>('/api/v1/agent/skills', { signal }),
  })
}
