import { lazy, type ComponentProps } from 'react'
import { AsyncContent } from '@/components/AsyncContent'
import { Skeleton } from '@/components/ui/skeleton'

const CandleChart = lazy(() => import('./CandleChart'))

export function PriceChart(props: ComponentProps<typeof CandleChart>) {
  return <AsyncContent fallback={<Skeleton className={props.compact ? 'size-full' : 'price-chart'} />}>
    <CandleChart {...props} />
  </AsyncContent>
}
