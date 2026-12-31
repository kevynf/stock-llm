# 安装与部署

**简体中文** | [English](deployment.en.md)

[Windows 客户端](#windows-客户端) | [本地运行](#本地运行) | [Docker Compose 部署](#docker-compose-部署) | [服务配置](#服务配置)

## Windows 客户端

### 首次启动

从 [Releases](https://github.com/kevynf/stock-llm/releases) 选择 Windows x64 版本。两种版本功能相同，工作区各自独立。

| 版本 | 启动方式 | 工作区 |
| --- | --- | --- |
| 安装版 | 运行 `*-setup.exe`，通过快捷方式或安装目录中的 `StockLLM.exe` 打开 | `%LOCALAPPDATA%\StockLLM\workspace` |
| 便携版 | 将 `*-portable.zip` 完整解压到新的可写目录，运行 `StockLLM.exe` | 程序旁的 `workspace` |

安装向导支持简体中文和英文，可选择安装位置、开始菜单文件夹、桌面快捷方式及安装后是否启动。语言选择仅影响安装向导。安装版仅为当前用户安装，卸载时保留工作区。

首次启动会创建 SQLite 数据库，旧版 PostgreSQL 工作区不会迁移。使用方法见[使用指南](usage.md)。

### 工作区与退出

| 目录 | 内容 |
| --- | --- |
| `workspace/agent/` | 个人 Skills、Pi 工作目录和选择记住的模型密钥 |
| `workspace/data/` | `stockllm.db`、会话和文档原件 |
| `workspace/data/market.db` | 可重建的行情缓存 |
| `workspace/data/workspaces/<对话 ID>/` | 当前文件位于 `files/`，历史版本位于 `history/` |

请勿分享包含私人资料和凭据的 `workspace`。

默认关闭窗口会将工作台隐藏到托盘，保留当前页面和未发送的输入，计划任务继续运行。从托盘菜单选择「显示工作台」即可返回。隐藏期间页面仍占用内存。

要在关窗时退出，请取消勾选「关闭窗口时最小化到托盘」。移动便携版前请选择「退出 StockLLM」。退出会中断正在执行的研究。

桌面版使用内置 Bun 运行本地服务。个人知识库使用 SQLite FTS5 全文检索，配置向量模型并授权后可在本机计算向量相似度。自托管版使用 Node.js、PostgreSQL 和 pgvector。两端的工作区独立，不自动同步。

## 本地运行

从源码运行网页版需准备 Node.js 26 和 pnpm 12.21。在仓库根目录运行 `pnpm bootstrap`，然后选择一种数据库配置。

### 项目内数据库

首次运行用 micromamba 安装 PostgreSQL 16 和 pgvector。已有 `.stockllm-dev/pg` 时可跳过。也可以用 `STOCKLLM_DEV_PG_BIN` 指定已有工具的二进制目录。

```sh
micromamba create -p .stockllm-dev/pg -c conda-forge postgresql=16 pgvector
```

### 外部数据库

在 `.env.dev` 设置 `DATABASE_URL` 和 `STOCKLLM_MARKET_DATABASE_URL`。需要创建或更新数据库表时，临时添加同库的 `STOCKLLM_ADMIN_DATABASE_URL`，依次运行 `pnpm build` 和 `node --env-file=.env.dev packages/database/dist/setup.js`，完成后移除管理员凭据。

### 数据插件

财报可直接查询。需要行情、公告、交易日历或 PDF 时，启动前用 uv 安装插件。

```sh
uv venv --python 3.12
uv pip install -r plugins/python/requirements.txt
```

### 启动与停止

运行 `pnpm dev`，打开[工作台](http://127.0.0.1:8768)。按 Ctrl+C 停止。启动异常时检查[健康接口](http://127.0.0.1:8768/api/v1/health)和 `.stockllm-dev/postgres.log`。

保留 `.env.dev` 和 `.stockllm-dev`。工作台和项目内数据库的默认端口分别为 8768 和 55432，可用 `STOCKLLM_PORT` 和 `STOCKLLM_DEV_DB_PORT` 修改。

## Docker Compose 部署

在仓库根目录使用 Compose v2。默认仅监听 `127.0.0.1:8768`。如设置 `STOCKLLM_APP_TOKEN`，客户端须提供 `X-StockLLM-Token`，浏览器不会自动获得令牌。

### 准备凭据

在 `$HOME/stockllm-compose.env` 为每项填写不同的 64 位随机十六进制密码。限制文件访问权限。已有数据卷请沿用原凭据。

```dotenv
STOCKLLM_ADMIN_DB_PASSWORD=
STOCKLLM_APP_DB_PASSWORD=
STOCKLLM_MARKET_DB_PASSWORD=
```

需要数据插件时，在同一文件添加 `STOCKLLM_WITH_PYTHON_SDK=1` 后重新构建。

### 启动与停止

```sh
docker compose --env-file "$HOME/stockllm-compose.env" config --quiet
docker compose --env-file "$HOME/stockllm-compose.env" up -d --build
docker compose --env-file "$HOME/stockllm-compose.env" ps -a
```

`setup` 完成初始化后正常退出。打开[工作台](http://127.0.0.1:8768)。

停止时请保留数据卷。不要加 `-v`，它会删除数据库和文档卷。

```sh
docker compose --env-file "$HOME/stockllm-compose.env" down
```

### 容器开发

按相同格式准备独立的 `.env.dev`。需要调试时在 `up` 前添加 `-f compose.debug.yaml`。

```sh
docker compose -p stockllm-dev --env-file .env.dev -f compose.yaml -f compose.dev.yaml up --build
```

## 服务配置

### 模型与检索

设置页输入的密钥默认在服务退出后失效。「记住密钥」会按服务地址明文保存密钥。桌面版保存在 `workspace/agent/auth.json`，网页版保存在服务状态目录的 `auth.json`。

| 用途 | 环境变量 |
| --- | --- |
| 本机 DeepSeek | `DEEPSEEK_API_KEY` |
| 容器模型 | `STOCKLLM_MODEL_BASE_URL`、`STOCKLLM_MODEL`、`STOCKLLM_MODEL_API_KEY` |
| 向量检索 | `STOCKLLM_EMBEDDING_BASE_URL`、`STOCKLLM_EMBEDDING_MODEL`、`STOCKLLM_EMBEDDING_API_KEY`，可选 `STOCKLLM_EMBEDDING_VERSION` |

文档向量化需单独授权。仅在允许发送查询文本时设置 `STOCKLLM_EMBEDDING_ALLOW_QUERY=true`。

### 数据来源

| 功能 | 配置 |
| --- | --- |
| 财报 | 直连东方财富 |
| 搜索与公告 | AKShare 或 `STOCKLLM_AKTOOLS_URL`，可选 `STOCKLLM_AKTOOLS_TOKEN`。仅搜索使用 `STOCKLLM_SEARCH_AKTOOLS_URL` 和 `STOCKLLM_SEARCH_AKTOOLS_TOKEN` |
| 日线、交易日历、PDF | BaoStock 和 pypdf。`STOCKLLM_PYTHON` 可指定解释器绝对路径或 `off` |
| 筛选与缓存 | `STOCKLLM_LIVE_POOL_SIZE` 默认 24 家，上限 50 家，最多展示 20 家。`STOCKLLM_CACHE_BUDGET_MB` 默认 512 MiB |

### MCP

Exa 和 Tavily 使用官方远程 MCP，默认停用。可分别设置 `STOCKLLM_EXA_API_KEY` 和 `STOCKLLM_TAVILY_API_KEY` 后重启服务。桌面版需从托盘退出后再打开。未设置时使用服务商的免密钥额度。不要将密钥填入服务地址。

Windows 客户端随包提供 AKTools。源码运行时安装数据插件，Compose 部署时启用 `STOCKLLM_WITH_PYTHON_SDK=1`。服务通过本机 stdio 按需启动，无需开放端口。

绑定金融数据的工具须返回 `data_mode=live`、`truncated=false` 和符合[数据契约](../packages/stock-data/src/contracts.ts)的 `data`。

本机 stdio 使用 `STOCKLLM_MCP_STDIO`，以服务名为 JSON 键，值包含绝对路径 `command`、参数数组 `args` 和工具名数组 `tools`。界面地址填 `http://localhost/stdio/服务名`。只配置可信程序。
