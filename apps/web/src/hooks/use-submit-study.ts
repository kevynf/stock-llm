import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Run, RunInput, Thread } from '@stockllm/contracts'
import { request } from '@/api'
import { importDocument } from './use-documents'
import { refreshLists, saveRun, type Conversation } from './use-run-stream'

export function useSubmitStudy(chatId: string, onSuccess: (run: Run) => void) {
  const client = useQueryClient()
  const threadId = useRef(chatId)
  const documents = useRef(new WeakMap<File, string>())
  const attempt = useRef({ payload: '', id: '' })
  const [uploading, setUploading] = useState<File>()
  const submit = useMutation({
    mutationFn: async ({ study, files }: { study: Omit<RunInput, 'request_id'>; files: File[] }) => {
      if (files.length && !threadId.current) {
        const thread = await request<Thread>('/api/v1/threads', {
          method: 'POST', body: JSON.stringify({ title: study.prompt.slice(0, 48) }),
        })
        threadId.current = thread.id
        void client.invalidateQueries({ queryKey: ['threads'] })
      }
      const ids = new Set(study.document_ids)
      for (const file of files) {
        let id = documents.current.get(file)
        if (!id) {
          setUploading(file)
          const document = await importDocument(client, file, {
            title: file.name, scope: 'chat', scope_id: threadId.current, allow_embedding: false,
          })
          id = document.id
          documents.current.set(file, id)
        }
        ids.add(id)
      }
      setUploading(undefined)
      const input = {
        ...study,
        chat_id: threadId.current || undefined,
        document_ids: ids.size ? [...ids] : undefined,
      }
      const payload = JSON.stringify(input)
      if (attempt.current.payload !== payload) attempt.current = { payload, id: crypto.randomUUID() }
      return request<Run>('/api/v1/runs', {
        method: 'POST',
        body: JSON.stringify({ ...input, request_id: attempt.current.id }),
      })
    },
    onSuccess: async run => {
      attempt.current = { id: '', payload: '' }
      await client.cancelQueries({ queryKey: ['thread', run.chat_id] })
      client.setQueryData<Conversation>(['thread', run.chat_id], current => current ?? {
        id: run.chat_id, updated_at: run.created_at, title: run.prompt.slice(0, 48), runs: [],
      })
      saveRun(client, run)
      refreshLists(client)
    },
  })
  return {
    submit: (study: Omit<RunInput, 'request_id'>, files: File[]) => submit.mutate({ study, files }, { onSuccess }),
    pending: submit.isPending,
    error: submit.error,
    attachmentState: (file: File) => {
      if (documents.current.has(file)) return 'done'
      if (uploading !== file) return 'idle'
      return submit.error ? 'error' : 'uploading'
    },
  } as const
}
