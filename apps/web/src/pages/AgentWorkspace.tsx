import { lazy, useEffect, useState } from 'react'
import { AsyncContent } from '@/components/AsyncContent'
import { useQuery } from '@tanstack/react-query'
import { threadsQuery } from '@/hooks/workspace-queries'
import { pages, WorkspaceSidebar, type Page } from '@/components/WorkspaceSidebar'
import { ScrollArea } from '@/components/ui/scroll-area'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { Spinner } from '@/components/ui/spinner'
import { ChatPage } from './ChatPage'

const WatchlistPage = lazy(() => import('./WatchlistPage').then(module => ({ default: module.WatchlistPage })))
const LibraryPage = lazy(() => import('./LibraryPage').then(module => ({ default: module.LibraryPage })))
const BoardPage = lazy(() => import('./BoardPage').then(module => ({ default:module.BoardPage })))
const AutomationsPage = lazy(() => import('./AutomationsPage').then(module => ({ default: module.AutomationsPage })))
const SettingsPage = lazy(() => import('./SettingsPage').then(module => ({ default: module.SettingsPage })))

function locationState() {
  const [name, param = '', run = ''] = window.location.hash.slice(1).split('/')
  const page: Page = Object.hasOwn(pages, name) ? name as Page : 'chat'
  return {
    page,
    chatId: page === 'chat' && /^[\w-]+$/.test(param) ? param : '',
    runId: page === 'chat' && /^[\w-]+$/.test(run) ? run : '',
    codes: page === 'research' || page === 'compare' ? param.split(',').filter(code => /^\d{6}$/.test(code)) : [],
  }
}

export default function AgentWorkspace() {
  const [defaultOpen] = useState(() => !document.cookie.split('; ').includes('sidebar_state=false'))
  const [{ page, chatId, runId, codes }, setRoute] = useState(locationState)
  const [jump, setJump] = useState(0)
  const [revision, setRevision] = useState(0)
  const threads = useQuery({
    ...threadsQuery,
    refetchInterval: 45_000,
    refetchOnWindowFocus: true,
  })
  const title = chatId ? threads.data?.find(thread => thread.id === chatId)?.title || '研究对话' : pages[page].title
  useEffect(() => {
    const change = () => setRoute(locationState())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    document.title = `${title} · StockLLM`
  }, [title])

  function navigate(next: Page, param = '') {
    const hash = `#${next}${param ? `/${param}` : ''}`
    if (window.location.hash !== hash) window.location.hash = hash
    else if (!param) setRevision(value => value + 1)
    else if (next === 'chat' && runId) setJump(value => value + 1)
  }

  const openChat = (id: string) => navigate('chat', id)
  const menu = <SidebarTrigger className="md:hidden" aria-label="打开侧栏" title="打开侧栏" />
  const management = page === 'watchlist' || page === 'library' || page === 'settings' || page === 'automations'
  return <SidebarProvider defaultOpen={defaultOpen} className="h-svh min-h-0 overflow-hidden">
    <WorkspaceSidebar page={page} chatId={chatId} threads={threads} onNavigate={navigate} />
    <SidebarInset className="h-full min-h-0 min-w-0 overflow-hidden">
      {page === 'board' ? <AsyncContent fallback={<Spinner className="m-auto" />}><BoardPage menu={menu} /></AsyncContent> : management ? <>
        <header className="flex h-14 shrink-0 items-center gap-2 px-4">
          {menu}
          <h1 className="truncate text-sm font-medium">{title}</h1>
        </header>
        <ScrollArea className="min-h-0 flex-1" key={page}>
          <div className="page-content w-full min-w-0 px-4 pb-4">
            <AsyncContent key={page} fallback={<Spinner className="mx-auto" />}>
              {page === 'library' && <LibraryPage onOpenChat={openChat} />}
              {page === 'settings' && <SettingsPage onOpenChat={openChat} />}
              {page === 'automations' && <AutomationsPage onOpenChat={openChat} onCreate={() => navigate('automation')} />}
              {page === 'watchlist' && <WatchlistPage onStudy={selected => navigate(selected.length === 1 ? 'research' : 'compare', selected.join(','))} />}
            </AsyncContent>
          </div>
        </ScrollArea>
      </> : <ChatPage
        key={[page, chatId, codes.join(','), revision].join('/')}
        chatId={chatId}
        targetRunId={runId}
        jump={jump}
        initialIntent={page}
        codes={codes}
        title={title}
        menu={menu}
        onOpenChat={openChat}
        onSettings={() => navigate('settings')}
      />}
    </SidebarInset>
  </SidebarProvider>
}
