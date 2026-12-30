import ReactMarkdown, { type AllowElement, type Components } from 'react-markdown'
import type { ReactNode } from 'react'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'

import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

const markdownComponents: Components = {
  h1: ({ children }) => <h1 className="text-lg leading-7 font-semibold not-first:mt-3">{children}</h1>,
  h2: ({ children }) => <h2 className="text-base leading-6 font-semibold not-first:mt-3">{children}</h2>,
  h3: ({ children }) => <h3 className="font-semibold not-first:mt-2">{children}</h3>,
  p: ({ children }) => <p className="break-words">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5 [&>li+li]:mt-1">{children}</ul>,
  ol: ({ children, start }) => <ol start={start} className="list-decimal pl-5 [&>li+li]:mt-1">{children}</ol>,
  li: ({ children }) => <li className="pl-1 [&>*+*]:mt-1">{children}</li>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>,
  a: ({ children, href }) => <a className="break-all text-primary underline underline-offset-4" href={href} target="_blank" rel="noreferrer">{children}</a>,
  pre: ({ children }) => <ScrollArea scrollbars="horizontal" className="max-w-full rounded-md bg-muted pb-2.5"><pre className="w-max min-w-full p-3 font-mono text-xs leading-5">{children}</pre></ScrollArea>,
  code: ({ children, className }) => <code className={cn('rounded bg-muted px-1 py-0.5 font-mono text-xs', className)}>{children}</code>,
  table: ({ children }) => <Table className="leading-5 tabular-nums">{children}</Table>,
  thead: ({ children }) => <TableHeader className="bg-muted/50">{children}</TableHeader>,
  tbody: ({ children }) => <TableBody>{children}</TableBody>,
  tr: ({ children }) => <TableRow>{children}</TableRow>,
  th: ({ children, style }) => <TableHead style={style} className="px-3 py-2">{children}</TableHead>,
  td: ({ children, style }) => <TableCell style={style} className="max-w-64 px-3 py-2.5 align-top whitespace-normal [word-break:keep-all]">{children}</TableCell>,
  img: ({ src, alt }) => <img className="h-auto max-w-full" src={src} alt={alt ?? ''} />,
  hr: () => <Separator />,
  input: ({ checked }) => <input className="mr-2 align-middle" type="checkbox" checked={checked} disabled readOnly />,
}

type Parent = NonNullable<Parameters<AllowElement>[2]>

function collectSources() {
  return (tree:Parent) => {
    const ids = new Set<string>()
    let hasTable = false
    function visit(parent:Parent) {
      for (const node of parent.children) {
        if (node.type !== 'element') continue
        if (node.tagName === 'table') hasTable = true
        const href = node.properties.href
        if (node.tagName === 'a' && typeof href === 'string' && href.startsWith('#source-')) ids.add(href.slice(8))
        visit(node)
      }
    }
    visit(tree)
    tree.children.push({type:'element',tagName:'footer',properties:{ids:[...ids],hasTable},children:[]})
  }
}

export default function MarkdownMessage({ content, allowImages = true, citation, references }: {
  content: string
  allowImages?: boolean
  citation?: (id: string) => ReactNode
  references?: (ids:string[],hasTable:boolean) => ReactNode
}) {
  const components: Components = { ...markdownComponents }
  if (!allowImages) components.img = ({ alt }) => alt
  if (citation) {
    components.a = ({ href, children }) => href?.startsWith('#source-')
      ? citation(href.slice(8))
      : children
  }
  if (references) components.footer = ({node}) => {
    const ids = node?.properties.ids
    return Array.isArray(ids) ? references(ids.map(String),!!node?.properties.hasTable) : null
  }
  const text = citation ? content
    .replace(/(\d)(亿元|万元|[%％元股倍项名])([ \t]*\[(?:[a-f0-9]{16}|[a-f0-9-]{36})\])[ \t]*\2(?=[ \t\r\n|，。；、]|$)/gi, '$1$2$3')
    .replace(/证据(?:编号|ID)[：: \t]*([a-f0-9]{16}|[a-f0-9-]{36})(?![\w-])/gi, '[$1]')
    .replace(/(\[([a-f0-9]{16}|[a-f0-9-]{36})\])(?:[ \t]*\[\2\](?!\())+/gi, '$1')
    .replace(/[ \t]*\[([a-f0-9]{16}|[a-f0-9-]{36})\](?!\()/gi, '\u2060[$1](#source-$1)') : content
  return <div className="flex min-w-0 max-w-full flex-col gap-2.5 wrap-anywhere text-sm leading-7">
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={references ? [collectSources] : []} components={components}>
      {text}
    </ReactMarkdown>
  </div>
}
