import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RotateCcwIcon, TriangleAlertIcon } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import { App } from './App'
import { api, HealthContractError, initializeRuntime, restartBackend, validateHealth } from './api'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import './styles.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      // Keep resolved data long enough that switching pages does not refetch
      // research records or stock details the user just looked at.
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
    },
  },
})

document.documentElement.classList.add('dark')
const root = createRoot(document.getElementById('root')!)
let errorHandlersInstalled = false

function StartupLoading({ step }: { step: string }) {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          <span>{step}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          首次启动需要解压本地服务，可能需要十几秒。
        </p>
      </div>
    </main>
  )
}

function StartupFailure({ message, onRetry }: { message: string; onRetry: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false)
  const retry = async () => {
    setRetrying(true)
    try {
      await onRetry()
    } finally {
      setRetrying(false)
    }
  }
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Alert variant="destructive" className="max-w-md">
        <TriangleAlertIcon />
        <AlertTitle>本地服务不可用</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-3">
          <p>{message}</p>
          <Button variant="outline" disabled={retrying} onClick={() => void retry()}>
            {retrying ? <Spinner data-icon="inline-start" /> : <RotateCcwIcon data-icon="inline-start" />}
            重新连接
          </Button>
        </AlertDescription>
      </Alert>
    </main>
  )
}

function renderApp() {
  if (!errorHandlersInstalled) {
    const report = (event: string, message: string) => {
      void api.reportClientLog({ level: 'error', event, message: message.slice(0, 1000), location: window.location.href })
    }
    window.addEventListener('error', (event) => report('window_error', event.message || '页面发生未知错误'))
    window.addEventListener('unhandledrejection', (event) => {
      const message = event.reason instanceof Error ? event.reason.message : '页面发生未处理的异步错误'
      report('unhandled_rejection', message)
    })
    errorHandlersInstalled = true
  }
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          <TooltipProvider delay={0} closeDelay={0}>
            <App />
          </TooltipProvider>
        </MotionConfig>
      </QueryClientProvider>
    </StrictMode>,
  )
}

async function waitForBackend(onProgress: (step: string) => void) {
  let lastError: unknown
  // The packaged sidecar unpacks itself on first launch (several seconds), so
  // allow a generous boot window instead of giving up after a few attempts.
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      validateHealth(await api.health(1_000))
      onProgress('本地服务已就绪')
      return
    } catch (error) {
      if (error instanceof HealthContractError) throw error
      lastError = error
      // Surface what the startup sequence is actually doing, so a slow cold
      // start reads as expected work rather than a frozen screen.
      onProgress(
        attempt < 8
          ? '正在启动本地服务…'
          : attempt < 24
            ? '正在解压本地服务（首次启动较慢）…'
            : attempt < 48
              ? '正在验证数据源与缓存…'
              : '本地服务启动时间较长，仍在等待…',
      )
      await new Promise((resolve) => window.setTimeout(resolve, 250))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('无法连接到本地服务。')
}

async function start(restart = false) {
  root.render(<StartupLoading step="正在准备本地服务…" />)
  await initializeRuntime()
  if (restart) {
    root.render(<StartupLoading step="正在重启本地服务…" />)
    await restartBackend()
  }
  await waitForBackend((step) => root.render(<StartupLoading step={step} />))
  renderApp()
}

function showStartupFailure(error: unknown) {
  const message = error instanceof Error ? error.message : '启动本地服务时发生未知错误。'
  root.render(<StartupFailure message={message} onRetry={() => start(true).catch(showStartupFailure)} />)
}

void start().catch(showStartupFailure)
