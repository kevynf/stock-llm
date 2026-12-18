import { usePreferences } from '@/hooks/use-preferences'
import { QueryState, type ManagementProps } from '@/components/management/Management'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ModelSettings } from '@/components/settings/ModelSettings'
import { SkillSettings } from '@/components/settings/SkillSettings'
import { McpSettings } from '@/components/settings/McpSettings'
import { DataSources } from '@/components/settings/DataSources'
import { DiagnosticsPanel } from '@/components/settings/DiagnosticsPanel'

export function SettingsPage({ onOpenChat }: ManagementProps) {
  const prefs = usePreferences()
  return <Tabs defaultValue="model" className="w-full gap-4">
    <TabsList aria-label="设置" className="h-auto max-w-full flex-wrap">
      <TabsTrigger value="model">模型与权限</TabsTrigger>
      <TabsTrigger value="skills">Skills</TabsTrigger>
      <TabsTrigger value="mcp">MCP</TabsTrigger>
      <TabsTrigger value="sources">数据源</TabsTrigger>
      <TabsTrigger value="diagnostics">费用与诊断</TabsTrigger>
    </TabsList>
    <TabsContent value="model" keepMounted>
      <QueryState query={prefs} />
      {prefs.data && <ModelSettings saved={prefs.data} />}
    </TabsContent>
    <TabsContent value="skills"><SkillSettings /></TabsContent>
    <TabsContent value="mcp">
      <QueryState query={prefs} />
      {prefs.data && <McpSettings saved={prefs.data} />}
    </TabsContent>
    <TabsContent value="sources"><DataSources /></TabsContent>
    <TabsContent value="diagnostics"><DiagnosticsPanel onOpenChat={onOpenChat} /></TabsContent>
  </Tabs>
}
