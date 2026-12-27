import { useState } from 'react'
import { useRunSnapshot } from '@/hooks/use-run-stream'
import { Columns3 } from 'lucide-react'
import type { Block, Run } from '@stockllm/contracts'
import { QueryState, type ManagementProps } from '@/components/management/Management'
import { RunComparison } from '@/components/management/RunComparison'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'

type Props = ManagementProps & { run: Run; review: Extract<Block, { type: 'review' }> }

export function RunReview({ run, review, onOpenChat }: Props) {
  const [open, setOpen] = useState(false)
  const previous = review.previous_run_id
  const baseline = useRunSnapshot(previous, open)
  return <Item size="sm" variant="outline">
    <ItemContent>
      <ItemTitle>{!previous ? '已保存本次跟踪基线' : review.changed ? '研究数据或引用有变化' : '与上次基线一致'}</ItemTitle>
      <ItemDescription>{previous ? `新增 ${review.added} 项引用，仅前次包含 ${review.removed} 项。` : '下次正式运行会与本次结果对照。'}</ItemDescription>
    </ItemContent>
    {previous && <ItemActions>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button size="sm" variant="outline" />}><Columns3 data-icon="inline-start" />核对变化</DialogTrigger>
        <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>核对变化</DialogTitle>
            <DialogDescription>对照本次结果与上次完整的正式运行。</DialogDescription>
          </DialogHeader>
          <QueryState query={baseline} />
          {baseline.data && <RunComparison runs={[run,baseline.data]} onOpenChat={id => {
            setOpen(false)
            onOpenChat(id)
          }} />}
        </DialogContent>
      </Dialog>
    </ItemActions>}
  </Item>
}
