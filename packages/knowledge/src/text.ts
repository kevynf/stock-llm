import { randomUUID } from 'node:crypto'
import { KnowledgeError } from './support.js'

const aliases = [
  ['roe', '净资产收益率'],
  ['roa', '总资产收益率'],
  ['eps', '每股收益'],
  ['pe', '市盈率'],
  ['pb', '市净率'],
  ['fcf', '自由现金流'],
]

export function keywords(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase()
  const tokens = new Set<string>()
  for (const match of normalized.matchAll(/\p{Script=Han}+|[a-z0-9]+/gu)) {
    const word = match[0]
    if (/^[a-z0-9]/.test(word)) {
      if (word.length <= 64) tokens.add(word)
    } else {
      const characters = Array.from(word)
      if (characters.length === 1) tokens.add(word)
      for (let index = 1; index < characters.length; index++) {
        tokens.add(characters[index - 1] + characters[index])
      }
    }
  }
  for (const [alias, label] of aliases) {
    if (normalized.includes(label)) tokens.add(alias)
  }
  return [...tokens]
}

export function splitPages(pages: string[]) {
  const chunks: { id: string; page: number; ordinal: number; body: string }[] = []
  for (const [index, text] of pages.entries()) {
    let offset = 0
    let ordinal = 0
    while (offset < text.length) {
      const window = text.slice(offset, offset + 800)
      let length = window.length
      if (offset + length < text.length) {
        const paragraph = window.lastIndexOf('\n')
        const stop = paragraph >= 400 ? paragraph : Math.max(window.lastIndexOf('。'), window.lastIndexOf('；'))
        if (stop >= 400) length = stop + 1
        if (/[\uD800-\uDBFF]/.test(window[length - 1])) length--
      }
      const body = text.slice(offset, offset + length)
      chunks.push({ id: randomUUID(), page: index + 1, ordinal: ++ordinal, body })
      offset += length
    }
  }
  if (!chunks.some(chunk => chunk.body.trim())) throw new KnowledgeError(422, '文档没有可索引的正文')
  return chunks
}
