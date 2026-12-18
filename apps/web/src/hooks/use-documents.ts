import { useQuery, type QueryClient } from '@tanstack/react-query'
import type { DocumentInfo, DocumentInput } from '@stockllm/contracts'
import { request } from '@/api'

export const documentAccept = '.pdf,.txt,.md,.markdown'
const maxBytes = 8 * 1024 * 1024

export function documentIssue(file: File) {
  if (!documentAccept.split(',').some(ext => file.name.toLowerCase().endsWith(ext))) return '请选择 PDF、TXT 或 Markdown 文件。'
  if (!file.size || file.size > maxBytes) return '文件不能为空，单份不超过 8 MB。'
}

async function readDocument(source: File | string): Promise<Pick<DocumentInput, 'format' | 'content'>> {
  if (typeof source !== 'string') {
    const issue = documentIssue(source)
    if (issue) throw new Error(issue)
    if (/\.pdf$/i.test(source.name)) {
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = reader.onabort = () => reject(new Error('无法读取 PDF，请重新选择文件。'))
        reader.readAsDataURL(source)
      })
      return { format: 'pdf', content }
    }
  }
  const content = typeof source === 'string' ? source : await source.text()
  if (!content.trim()) throw new Error('文档没有可导入的内容。')
  if (new Blob([content]).size > maxBytes) throw new Error('正文不能超过 8 MB。')
  return { format: 'text', content }
}

export async function importDocument(client: QueryClient, source: File | string, metadata: Omit<DocumentInput, 'format' | 'content'>) {
  const input: DocumentInput = { ...metadata, ...await readDocument(source) }
  const document = await request<DocumentInfo>('/api/v1/documents', { method: 'POST', body: JSON.stringify(input) }, 120_000)
  void client.invalidateQueries({ queryKey: ['documents'] })
  void client.invalidateQueries({ queryKey: ['knowledge-search'] })
  return document
}

export function useDocuments(enabled = true) {
  return useQuery({
    queryKey: ['documents'],
    queryFn: ({ signal }) => request<DocumentInfo[]>('/api/v1/documents', { signal }),
    enabled,
  })
}

export async function resetKnowledgeCaches(client: QueryClient) {
  await Promise.all(['document', 'knowledge-search', 'thread', 'run', 'automation-runs', 'automations'].map((key) =>
    client.resetQueries({ queryKey: [key] })))
  await client.invalidateQueries({ queryKey: ['documents'] })
}
