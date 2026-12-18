import { type ManagementProps } from '@/components/management/Management'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Documents } from '@/components/library/Documents'
import { Memories } from '@/components/library/Memories'

export function LibraryPage({ onOpenChat }: ManagementProps) {
  return <Tabs defaultValue="documents" className="w-full gap-4">
    <TabsList aria-label="知识库与记忆">
      <TabsTrigger value="documents">文档</TabsTrigger>
      <TabsTrigger value="memories">长期偏好</TabsTrigger>
    </TabsList>
    <TabsContent value="documents"><Documents onOpenChat={onOpenChat} /></TabsContent>
    <TabsContent value="memories"><Memories /></TabsContent>
  </Tabs>
}
