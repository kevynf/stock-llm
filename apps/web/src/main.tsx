import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { RotateCcw, TriangleAlert } from 'lucide-react'
import { request } from './api'
import AgentWorkspace from './pages/AgentWorkspace'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import './styles.css'

const queryClient = new QueryClient({
  defaultOptions: {queries: {staleTime:30_000,retry:1,gcTime:300_000,refetchOnWindowFocus:false}},
})

function Workspace() {
  const health = useQuery({
    queryKey:['health'],
    queryFn:({signal}) => request<{protocol_version:number;capabilities:string[]}>('/api/v1/health',{signal},3000),
    retry:4,
    staleTime:Infinity,
  })
  const service = health.data
  if (service?.protocol_version === 1 && Array.isArray(service.capabilities) && service.capabilities.includes('agent-runs')) {
    return <AgentWorkspace />
  }
  return <main className="flex min-h-svh items-center justify-center p-6">
    {health.isFetching ? <div role="status" className="flex items-center gap-2 text-sm">
      <Spinner />正在连接研究服务…
    </div> : <Alert variant="destructive" className="max-w-md">
      <TriangleAlert />
      <AlertTitle>工作台暂时不可用</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <p>{health.error?.message ?? '服务协议不匹配，请核对应用版本和端口。'}</p>
        <Button variant="outline" onClick={() => void health.refetch()}><RotateCcw data-icon="inline-start" />重新连接</Button>
      </AlertDescription>
    </Alert>}
  </main>
}

document.documentElement.classList.add('dark')
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delay={0} closeDelay={0}>
        <Workspace />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
)
