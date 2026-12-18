# 配置与部署

[快速开始](../README.md) · [本地运行](#本地运行) · [模型与资料](#模型与资料) · [Docker 部署](#docker-compose-部署)

本机开发使用根目录的 `.env.dev`，Compose 部署使用下方的独立环境文件。终端同名变量优先。密钥仅交给服务端，避免放入 `VITE_` 变量、截图和日志。

## 本地运行

开发环境使用 PostgreSQL 16 和 pgvector。选一种方式即可。在根目录的 `.env.dev` 中保存本地配置，终端同名变量优先。启动器为项目管理的数据库生成凭据，请保留此文件。

| 方式 | 准备工作 |
| --- | --- |
| 本机 | 运行下方命令安装项目专用数据库，或将 `STOCKLLM_DEV_PG_BIN` 指向含 `pg_ctl` 和 `initdb` 的工具目录 |
| WSLc 或 Docker | 准备 `pgvector/pgvector:pg16` 镜像。可用 `STOCKLLM_DEV_DB=wslc` 或 `STOCKLLM_DEV_DB=docker` 固定引擎 |
| 已有数据库 | 设置 `DATABASE_URL` 和 `STOCKLLM_MARKET_DATABASE_URL`。首次初始化空库或执行迁移时，额外提供同库的 `STOCKLLM_ADMIN_DATABASE_URL`，运行 `pnpm db:up` 后移除管理员凭据 |

```sh
micromamba create -p .stockllm-dev/pg -c conda-forge postgresql=16 pgvector
```

已有连接串优先。未指定时依次尝试项目内数据库、Windows 已缓存镜像的 WSLc 和 Docker。项目管理的数据库默认监听 `127.0.0.1:55432`，首次启动前可设 `STOCKLLM_DEV_DB_PORT`。本机集群位于 `.stockllm-dev/pgdata`，原件与会话默认保存在 `.stockllm-dev/state`。外部库由你管理，`pnpm dev` 不迁移外部库。

按[快速开始](../README.md#本地启动)启动后，Vite 在 5173 端口提供热更新，并将 `/api` 转发至 8768。要使用编译产物，先用 `Ctrl+C` 停止开发进程，再运行 `pnpm build` 和 `pnpm start`，打开 <http://127.0.0.1:8768>。`pnpm db:down` 单独停止项目管理的数据库并保留数据。

遇到启动问题时，先检查 [Vite 代理的健康接口](http://127.0.0.1:5173/api/v1/health)。若 [Node 健康接口](http://127.0.0.1:8768/api/v1/health) 也不可用，核对 `.env.dev`、端口占用和数据库日志。本机数据库日志位于 `.stockllm-dev/postgres.log`。

### Windows 客户端

`pnpm desktop` 启动开发环境和 Electrobun 窗口。设置 `STOCKLLM_APP_URL` 可连接已有的回环服务。安装版默认连接 `http://127.0.0.1:8768`，需由该地址同时提供界面和 API。安装包不含 Node 服务、数据库和可选 SDK。

使用系统 WebView2。Hutch 首次运行时在 `.tmp/hutch` 准备 Bun 和 SDK。用 `pnpm desktop:check` 检查类型，`pnpm desktop:build` 输出到 `apps/desktop/artifacts`。设置 `STOCKLLM_DESKTOP_CHECK=1` 可隐藏窗口检查服务协议与页面加载。

### 全容器开发

Windows 运行 `.\scripts\dev.ps1 -Docker`。追加 `check` 可执行检查，追加 `debug` 可在回环地址的 9229 端口调试。

其他平台按[部署指南](deployment.md#准备凭据)为开发环境单独生成三个密码，存入项目根目录的 `.env.dev`。保留已有文件，避免覆盖凭据。然后运行以下命令。

```sh
docker compose -p stockllm-dev --env-file .env.dev -f compose.yaml -f compose.dev.yaml up --build
```

## 模型与资料

- 在「设置 → 模型与权限」填写服务地址、模型标识和密钥。默认使用 `deepseek-flash`。本机支持系统密钥库或 `DEEPSEEK_API_KEY`。容器使用环境变量 `STOCKLLM_MODEL_BASE_URL`、`STOCKLLM_MODEL` 和 `STOCKLLM_MODEL_API_KEY`。切换地址后请核对密钥。测试连接会发送一次请求。
- 未配置模型时可查数据、比较公司和检索文档。开放式研究需要模型。启用记忆、知识库或外部工具后，相关偏好、资料片段或调用参数可能发往所选服务。
- 对话附件仅属于当前对话。导入知识库时可选择个人、对话或任务范围。撤回文档会清理相关引用片段，已保存的问题和回答仍在原对话中。扫描版 PDF 可能没有可提取的文字。
- 默认使用关键词检索。向量检索配置 `STOCKLLM_EMBEDDING_BASE_URL`、`STOCKLLM_EMBEDDING_MODEL`、`STOCKLLM_EMBEDDING_API_KEY` 和可选的 `STOCKLLM_EMBEDDING_VERSION`。文档向量化需要单独授权。仅在允许发送查询文本时设置 `STOCKLLM_EMBEDDING_ALLOW_QUERY=true`。

## 数据来源

| 功能 | 来源与配置 |
| --- | --- |
| 财报 | TypeScript 直连东方财富。多家公司比较时核对最近共同报告期 |
| 证券搜索、行情与公告目录 | 本地 AKShare 或 `STOCKLLM_AKTOOLS_URL` 和可选的 `STOCKLLM_AKTOOLS_TOKEN`。单独替换搜索用 `STOCKLLM_SEARCH_AKTOOLS_URL` 和 `STOCKLLM_SEARCH_AKTOOLS_TOKEN` |
| 日线、交易日历、PDF | 默认使用 BaoStock 和 pypdf。本机安装 uv 后运行 `pnpm plugin:install`，插件按需启动，空闲 30 秒后退出。`STOCKLLM_PYTHON` 可填写解释器绝对路径或 `off` |
| 股票筛选 | 未指定公司时，`STOCKLLM_LIVE_POOL_SIZE` 默认 24 家，最多 50 家，结果最多展示 20 家。行情缓存预算 `STOCKLLM_CACHE_BUDGET_MB` 默认 512 MiB |

当日筛选按成交额取样，历史日按证券代码取样。跨日期比较建议指定相同证券。看板沿用保存的查询条件，按默认来源刷新，不继承对话的 MCP 授权。金融磁贴每五分钟刷新，自选股和研究动态每分钟刷新。

## Skills 与 MCP

在「设置 → Skills」导入带 `name` 和 `description` 的 `SKILL.md`，上限 32 KiB。仅加载文本。示例见[内置研究方法](../skills/)。

1. 在「设置 → MCP」添加可信服务，填写 HTTPS 地址或本机回环 HTTP 地址。点击「发现工具」，勾选声明为只读的工具并保存。
2. 可将工具绑定到证券搜索、财报或不复权日线，每项能力只绑定一个启用的服务。AKTools 的 `get_data` 可先试查证券目录，再绑定搜索。自定义工具须返回 `data_mode=live`、`truncated=false` 和符合[数据契约](../packages/stock-data/src/contracts.ts)的 `data`。
3. 在研究范围中开启 MCP。自动化保存授权时的工具清单。地址或授权变更后，请重新核对任务并试跑。

本地 stdio 服务需要在宿主进程配置 `STOCKLLM_MCP_STDIO`。使用以服务名为键的 JSON 对象，每项包含绝对路径 `command`、参数数组 `args` 和工具名数组 `tools`，界面地址填 `http://localhost/stdio/服务名`。只配置可信程序。

## 自动化

从对话创建任务，试跑并核对资料后确认。修改草稿需重新试跑。试跑不更新正式基线或发送正式通知。「立即运行」不改变下次执行时间。部分资料无法核实时保留原基线。

计划按北京时间执行，需要应用服务运行。停机后合并到期计划，最多补跑一轮。公告检查按计划轮询，每家公司每次最多处理 8 个未处理版本。首次运行可能包含历史公告，上游移出目录的资料可能无法补查。

## Docker Compose 部署

在仓库根目录使用 Docker 和 Compose v2。默认只发布 `127.0.0.1:8768`，请保持回环地址限制。设置 `STOCKLLM_APP_TOKEN` 后客户端需提供 `X-StockLLM-Token`，普通浏览器页面不会自动获得令牌。

### 准备凭据

为管理员、应用和行情缓存分别生成随机密码。环境文件仅供当前用户读取。已有数据卷需使用原有凭据，单独修改文件不会轮换数据库密码。

PowerShell 7 用户可运行以下命令。

```powershell
$envFile = Join-Path $HOME 'stockllm-compose.env'
$names = 'STOCKLLM_ADMIN_DB_PASSWORD', 'STOCKLLM_APP_DB_PASSWORD', 'STOCKLLM_MARKET_DB_PASSWORD'
$lines = foreach ($name in $names) {
    $bytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
    "$name=$([Convert]::ToHexString($bytes))"
}
New-Item -ItemType File -Path $envFile -Value ($lines -join "`n") -ErrorAction Stop | Out-Null
```

在 Linux 或 macOS 上也可以用以下命令创建同样的文件。

```sh
(
  set -euC
  umask 077
  for name in STOCKLLM_ADMIN_DB_PASSWORD STOCKLLM_APP_DB_PASSWORD STOCKLLM_MARKET_DB_PASSWORD; do
    secret=$(openssl rand -hex 32)
    printf '%s=%s\n' "$name" "$secret"
  done > "$HOME/stockllm-compose.env"
)
```

### 启动与停止

按需把上面的模型和数据配置写入同一文件。默认镜像只安装 Node 运行环境。使用可选 SDK 时添加 `STOCKLLM_WITH_PYTHON_SDK=1` 并重新构建。容器内的回环地址指向容器自身。

```sh
docker compose --env-file "$HOME/stockllm-compose.env" config --quiet
docker compose --env-file "$HOME/stockllm-compose.env" up -d --build
docker compose --env-file "$HOME/stockllm-compose.env" ps -a
docker compose --env-file "$HOME/stockllm-compose.env" logs setup
```

`setup` 初始化扩展、角色和表后正常退出。打开 [工作台](http://127.0.0.1:8768/) 或 [健康检查](http://127.0.0.1:8768/api/v1/health)。健康检查仅验证应用与数据库，模型和数据来源需分别检查。

运行 `docker compose --env-file "$HOME/stockllm-compose.env" down` 停止服务。保留 `postgres-data` 和 `app-state` 两个卷，分别存放数据库以及文档原件、会话和导入的 Skills。加上 `-v` 会删除数据卷。
