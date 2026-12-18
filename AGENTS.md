# AGENTS.md

StockLLM 是个人 A 股研究工作台。浏览器和 Windows 客户端共用 React 界面，Fastify 在同一 Node.js 进程内运行研究任务、Pi Agent 和金融数据模块。

## 开始工作

- 先检查 `git status --short` 和相关文件的差异，保留已有改动。只修改当前任务需要的文件。
- 在仓库根目录使用 pnpm 和项目本地工具。首次安装或锁文件变化后运行 `pnpm bootstrap`。推荐 Node.js 26、pnpm 12.21。
- 运行前先检查已有服务。仅在需要联调时使用 `pnpm dev`，它会准备数据库并启动 Vite 和 Fastify。配置见[本地运行](docs/deployment.md#本地运行)。
- Windows 上隐藏后台进程的控制台。只有需要交互时才打开桌面窗口。只停止本次任务启动的进程。

## 代码结构

- `apps/web/src` 的页面组合业务组件。相同操作共用校验、请求、缓存刷新和错误反馈。优先复用 `components/ui` 中的 shadcn/ui Base Nova 组件。
- `apps/server/src/routes.ts` 注册路由。`research` 编排研究，`automation` 管理计划和复核，`genui` 为对话和看板生成磁贴与快照，`board` 管理抽屉和布局。
- `packages/contracts` 定义跨端类型。修改接口时同步检查服务端校验、前端消费和已保存快照的回放。
- `packages/agent` 管理 Pi 会话、模型和工具。`skills/` 是产品运行时加载的研究方法。
- `packages/stock-data/src` 按能力路由。数据源适配放在 `providers/`，选样与评分放在 `screening/`，按研究授权装配的入口是 `apps/server/src/market.ts`。`plugins/python` 只封装可选 SDK。
- `packages/database` 管理 Drizzle 迁移与 PostgreSQL 连接。业务表使用 `app`，可重建的行情缓存使用 `market_cache`。`packages/knowledge` 负责文档、检索和记忆。
- `apps/desktop` 负责 Electrobun 窗口、托盘和本机服务连接。业务交互在 Web 端实现。

## Code Review Rules

- 真实查询失败时返回明确错误。仅在显式选择示例模式时使用模拟数据。
- 历史研究只使用截止日已公开的版本。保留来源、报告期、披露时间和单位。行情选区的图表与证据摘要应来自同一段原始快照。
- 由服务端校验模型输出、证券范围、文档权限、MCP 授权和调用预算。模型只能提出写入草稿。看板刷新不得沿用对话的临时授权。
- 创建自动化前核对试跑与草稿版本。试跑和资料不完整的运行不得推进正式基线。提交运行结果时保留租约与任务版本检查。
- 不在仓库、日志或截图中暴露凭据与私人研究资料。保留本地环境文件、原件、会话和数据库卷。

## 验证与交付

- 改动 TypeScript 后运行 `pnpm check`。涉及构建、依赖或跨包改动时运行 `pnpm build`。修改桌面端另运行 `pnpm desktop:check`。
- 界面改动验证受影响的操作、键盘访问、窄屏布局与失败状态。优先用示例数据复现，明确区分模拟验证与真实服务联调。
- 仅修改文档时检查本地链接、命令和路径。修改发布记录后运行 `pnpm version:check`。只有明确要求准备发布时才提升版本号，推送版本标签会触发正式发布。
- 提交前检查 `git diff --check` 和新增文件。说明实际运行的检查及未验证项。提交与 PR 遵循[贡献约定](CONTRIBUTING.md)。
