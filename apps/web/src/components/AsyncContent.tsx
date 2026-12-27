import { Component, Suspense, type ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

type Props = { children: ReactNode; fallback: ReactNode; unavailable?: ReactNode }

export class AsyncContent extends Component<Props> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return this.props.unavailable ?? <Alert>
        <AlertTitle>此内容暂时无法显示</AlertTitle>
        <AlertDescription>请检查网络，保存未提交的内容后刷新页面。</AlertDescription>
      </Alert>
    }
    return <Suspense fallback={this.props.fallback}>{this.props.children}</Suspense>
  }
}
