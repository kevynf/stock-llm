import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Bell, BookOpen, CalendarClock, ChartCandlestick, Columns3, LayoutGrid, ListFilter, MessageCircle, Search, Settings, SquarePen, Star, Trash2, X } from 'lucide-react'
import type { Thread } from '@stockllm/contracts'
import { request } from '@/api'
import { formatDataTime } from '@/lib/date'
import { runPath } from '@/hooks/use-run-stream'
import { notificationsQuery, type Notification } from '@/hooks/workspace-queries'
import { resetKnowledgeCaches } from '@/hooks/use-documents'
import { Trash } from '@/components/chat/WorkspaceFiles'
import { StockLLMIcon } from '@/components/StockLLMIcon'
import { ConfirmAction, RequestError } from '@/components/management/Management'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuAction, SidebarMenuButton, SidebarMenuItem, SidebarSeparator, SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const pages = {
  chat: { title: '新对话', icon: SquarePen },
  board: { title: '自由看板', icon: LayoutGrid },
  research: { title: '个股研究', icon: ChartCandlestick },
  screen: { title: '股票筛选', icon: ListFilter },
  compare: { title: '公司比较', icon: Columns3 },
  watchlist: { title: '自选股', icon: Star },
  automation: { title: '创建自动化', icon: CalendarClock },
  automations: { title: '自动化', icon: CalendarClock },
  library: { title: '知识库与记忆', icon: BookOpen },
  settings: { title: '设置', icon: Settings },
}

export type Page = keyof typeof pages

type SidebarProps = {
  page: Page
  chatId: string
  threads: UseQueryResult<Thread[]>
  onNavigate: (page: Page, param?: string) => void
}

function Notifications({ onOpen }: { onOpen: (update: Notification) => void }) {
  const [open, setOpen] = useState(false)
  const updates = useQuery({
    ...notificationsQuery,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
  const count = updates.data?.length ?? 0
  return <SidebarMenuItem>
    <SidebarMenuButton tooltip={count ? `${count} 条新动态` : '动态'} onClick={() => setOpen(true)}>
      <Bell fill={count ? 'currentColor' : 'none'} /><span>动态</span>
      {!!count && <Badge className="ml-auto group-data-[collapsible=icon]:hidden">{count}</Badge>}
    </SidebarMenuButton>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>研究动态</DialogTitle>
          <DialogDescription>{count ? `${count} 条未读更新` : updates.isPending ? '正在读取动态…' : '暂无未读更新'}</DialogDescription>
        </DialogHeader>
        <RequestError error={updates.error} retry={() => void updates.refetch()} />
        <ItemGroup>
          {updates.data?.map(update => <Item key={update.run_id} size="sm" variant="outline">
            <ItemContent className="min-w-0">
              <ItemTitle className="max-w-full"><span className="truncate" title={update.title}>{update.title}</span></ItemTitle>
              <ItemDescription>{formatDataTime(update.created_at)}</ItemDescription>
            </ItemContent>
            <ItemActions><Button variant="outline" size="sm" onClick={() => {
              setOpen(false)
              onOpen(update)
            }}>查看结果</Button></ItemActions>
          </Item>)}
        </ItemGroup>
      </DialogContent>
    </Dialog>
  </SidebarMenuItem>
}

export function WorkspaceSidebar({ page, chatId, threads, onNavigate }: SidebarProps) {
  const client = useQueryClient()
  const { isMobile, open, setOpen, setOpenMobile } = useSidebar()
  const compact = !isMobile && !open
  const toggleLabel = isMobile ? '关闭侧栏' : compact ? '展开侧栏' : '收起侧栏'
  const [search, setSearch] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const focusSearch = useRef(false)
  const sidebarContent = useRef<HTMLDivElement>(null)
  const [removing, setRemoving] = useState<Thread>()
  const filter = search.trim().toLowerCase()
  const chats = threads.data?.filter(thread => thread.title.toLowerCase().includes(filter)) ?? []

  useEffect(() => {
    if (!compact && focusSearch.current) {
      searchInput.current?.focus({ preventScroll: true })
      focusSearch.current = false
    }
  }, [compact])

  function filterChats(value: string) {
    setSearch(value)
    sidebarContent.current?.scrollTo({ top: 0 })
  }

  function navigate(next: Page, param = '') {
    onNavigate(next, param)
    if (search) filterChats('')
    setOpenMobile(false)
  }

  const openChat = (id: string) => navigate('chat', id)
  const remove = useMutation({
    mutationFn: (id: string) => request<void>(`/api/v1/threads/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      if (chatId === id) openChat('')
      setRemoving(undefined)
      client.removeQueries({ queryKey: ['thread', id] })
      void client.invalidateQueries({ queryKey: ['threads'] })
      void resetKnowledgeCaches(client)
      void client.invalidateQueries(notificationsQuery)
      void client.invalidateQueries({ queryKey: ['widget-data', { kind: 'activity' }] })
    },
  })

  function navItem(key: Page) {
    const { icon: Icon, title: label } = pages[key]
    return <SidebarMenuItem key={key}>
      <SidebarMenuButton aria-label={label} tooltip={label} onClick={() => navigate(key)} isActive={page === key && !chatId || key === 'automations' && page === 'automation'}>
        <Icon /><span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  }

  return <>
    <Sidebar collapsible="icon" className="sidebar-motion overflow-x-clip">
      <SidebarHeader className="shrink-0">
        <div className="flex h-10 items-center justify-between gap-2">
          {!compact && <div className="flex min-w-0 items-center gap-2 p-2">
            <StockLLMIcon aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate text-sm font-semibold">StockLLM</span>
          </div>}
          <SidebarTrigger size="icon" aria-expanded={!compact} aria-label={toggleLabel} title={toggleLabel} />
        </div>
        <SidebarMenu className="gap-2">
          {navItem('chat')}
          <SidebarMenuItem>
            {compact ? <SidebarMenuButton tooltip="搜索对话" aria-label="搜索对话" onClick={() => {
              focusSearch.current = true
              setOpen(true)
            }}><Search /></SidebarMenuButton> : <InputGroup>
              <InputGroupInput ref={searchInput} value={search} placeholder="搜索对话" aria-label="搜索对话"
                onChange={event => filterChats(event.target.value)}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Escape' && search) {
                    event.preventDefault()
                    event.stopPropagation()
                    filterChats('')
                  }
                  if (event.key === 'Enter' && filter && chats[0]) openChat(chats[0].id)
                }} />
              <InputGroupAddon><Search /></InputGroupAddon>
              {search && <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" aria-label="清空搜索" onClick={() => {
                  filterChats('')
                  searchInput.current?.focus()
                }}><X /></InputGroupButton>
              </InputGroupAddon>}
            </InputGroup>}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent ref={sidebarContent} className="overflow-x-hidden group-data-[collapsible=icon]:overflow-y-auto">
        {(!filter || compact) && <SidebarGroup className="shrink-0" aria-label="研究工具">
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              {navItem('board')}
              {navItem('research')}
              {navItem('screen')}
              {navItem('compare')}
              {navItem('watchlist')}
              {navItem('automations')}
              {navItem('library')}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>}
        <SidebarGroup className="shrink-0 group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel className="gap-2" aria-live="polite">
            {filter ? '搜索结果' : '最近对话'}
            {filter && threads.isSuccess && <Badge variant="secondary">{chats.length} 条</Badge>}
          </SidebarGroupLabel>
          <SidebarGroupContent>
            {threads.isPending && <Skeleton className="h-8" />}
            {threads.isError && <Button variant="outline" size="sm" onClick={() => void threads.refetch()}>重试加载对话</Button>}
            {threads.isSuccess && !chats.length && <p className="px-2 text-xs leading-6 text-muted-foreground">{filter ? '没有匹配的对话' : '暂无对话记录'}</p>}
            <SidebarMenu className="gap-1">
              {chats.map(thread => <SidebarMenuItem key={thread.id}>
                <SidebarMenuButton title={thread.title} isActive={thread.id === chatId} onClick={() => openChat(thread.id)}>
                  {thread.automation_id ? <CalendarClock /> : <MessageCircle />}
                  <span>{thread.title || '研究对话'}</span>
                </SidebarMenuButton>
                {!thread.automation_id && <Tooltip>
                  <TooltipTrigger render={<SidebarMenuAction showOnHover />} aria-label={`删除对话 ${thread.title}`} onClick={() => { remove.reset(); setRemoving(thread) }}>
                    <Trash2 />
                  </TooltipTrigger>
                  <TooltipContent>删除对话</TooltipContent>
                </Tooltip>}
              </SidebarMenuItem>)}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarSeparator />
      <SidebarFooter className="shrink-0"><SidebarMenu className="gap-1">
        <Notifications onOpen={update => {
          void client.invalidateQueries({ queryKey: ['thread', update.chat_id] })
          openChat(runPath(update.chat_id, update.run_id))
        }} />
        <Trash openChat={openChat} />
        {navItem('settings')}
      </SidebarMenu></SidebarFooter>
    </Sidebar>
    {removing && <ConfirmAction title="移至回收站？" action="移至回收站" destructive
      description={`“${removing.title}”的对话、研究记录、专属附件和文件可在 30 天内恢复。`}
      pending={remove.isPending} error={remove.error} onCancel={() => setRemoving(undefined)}
      onConfirm={() => remove.mutate(removing.id)} />}
  </>
}
