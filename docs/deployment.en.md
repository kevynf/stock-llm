# Installation and deployment

[简体中文](deployment.md) | **English**

[Windows client](#windows-client) | [Run from source](#run-from-source) | [Docker Compose](#docker-compose) | [Configuration](#configuration)

## Windows client

### First launch

Choose a Windows x64 build from [Releases](https://github.com/kevynf/stock-llm/releases). Both editions have the same features and separate workspaces.

| Edition | Launch | Workspace |
| --- | --- | --- |
| Installer | Run `*-setup.exe`, then use a shortcut or open `StockLLM.exe` in the installation folder | `%LOCALAPPDATA%\StockLLM\workspace` |
| Portable | Extract `*-portable.zip` to a new writable folder and run `StockLLM.exe` | `workspace` beside the executable |

The installer offers Simplified Chinese and English. Choose the installation folder, Start menu group, desktop shortcut and whether to launch after setup. The language choice only affects setup. Installation is per user and uninstalling preserves the workspace.

First launch creates a SQLite database. Existing PostgreSQL workspaces are not migrated. See the [user guide](usage.en.md) to get started.

### Workspace and shutdown

| Directory | Contents |
| --- | --- |
| `workspace/agent/` | Personal Skills, Pi files and any model keys you choose to remember |
| `workspace/data/` | `stockllm.db`, sessions and original documents |
| `workspace/data/market.db` | Rebuildable market data cache |
| `workspace/data/workspaces/<conversation ID>/` | Current files in `files/` and previous versions in `history/` |

Keep `workspace` private.

By default, closing the window hides it in the system tray. The current page and unsent input stay in memory, and scheduled tasks continue to run. Select **显示工作台** (Show workspace) from the tray menu to return.

To quit on close, clear **关闭窗口时最小化到托盘** (Minimize to tray on close). Select **退出 StockLLM** (Exit StockLLM) before moving the portable folder. Quitting interrupts active research.

Desktop runs the local service with bundled Bun. Personal document search uses SQLite FTS5 and can compute vector similarity locally when an embedding model is configured and authorized. Self-hosting uses Node.js, PostgreSQL and pgvector. The two workspaces are independent and do not sync.

## Run from source

To run the web app from source, install Node.js 26 and pnpm 12.21. Run `pnpm bootstrap` at the repository root, then choose one database option.

### Project database

Install PostgreSQL 16 and pgvector with micromamba once. Skip this step if `.stockllm-dev/pg` exists. Alternatively, point `STOCKLLM_DEV_PG_BIN` to an existing directory of PostgreSQL binaries.

```sh
micromamba create -p .stockllm-dev/pg -c conda-forge postgresql=16 pgvector
```

### External database

Set `DATABASE_URL` and `STOCKLLM_MARKET_DATABASE_URL` in `.env.dev`. To create or update database tables, temporarily set `STOCKLLM_ADMIN_DATABASE_URL` for the same database. Run `pnpm build` followed by `node --env-file=.env.dev packages/database/dist/setup.js`, then remove the admin credentials.

### Data plugins

Financial statements work directly. For prices, disclosures, trading calendars or PDFs, install the plugins with uv before startup.

```sh
uv venv --python 3.12
uv pip install -r plugins/python/requirements.txt
```

### Start and stop

Run `pnpm dev` and open the [workbench](http://127.0.0.1:8768). Press Ctrl+C to stop. For startup issues check [health](http://127.0.0.1:8768/api/v1/health) and `.stockllm-dev/postgres.log`.

Keep `.env.dev` and `.stockllm-dev`. The workbench and project database default to ports 8768 and 55432. Override them with `STOCKLLM_PORT` and `STOCKLLM_DEV_DB_PORT`.

## Docker Compose

Use Compose v2 at the repository root. The default binding is `127.0.0.1:8768`. If you set `STOCKLLM_APP_TOKEN`, clients must supply `X-StockLLM-Token`. Browsers do not receive it automatically.

### Credentials

Create `$HOME/stockllm-compose.env` with a different random 64-character hexadecimal password for each entry. Restrict access to the file. Keep existing credentials for existing volumes.

```dotenv
STOCKLLM_ADMIN_DB_PASSWORD=
STOCKLLM_APP_DB_PASSWORD=
STOCKLLM_MARKET_DB_PASSWORD=
```

For data plugins, add `STOCKLLM_WITH_PYTHON_SDK=1` to that file and rebuild.

### Start and stop

```sh
docker compose --env-file "$HOME/stockllm-compose.env" config --quiet
docker compose --env-file "$HOME/stockllm-compose.env" up -d --build
docker compose --env-file "$HOME/stockllm-compose.env" ps -a
```

The `setup` container exits after initialization. Open the [workbench](http://127.0.0.1:8768).

Keep the volumes when stopping. Adding `-v` deletes the database and document volumes.

```sh
docker compose --env-file "$HOME/stockllm-compose.env" down
```

### Container development

Prepare a separate `.env.dev` in the same format. For debugging add `-f compose.debug.yaml` before `up`.

```sh
docker compose -p stockllm-dev --env-file .env.dev -f compose.yaml -f compose.dev.yaml up --build
```

## Configuration

### Models and search

Keys entered in Settings expire when the service exits by default. Remembered keys are stored in plaintext by endpoint. Desktop uses `workspace/agent/auth.json` and the web service uses `auth.json` in its state directory.

| Purpose | Environment variables |
| --- | --- |
| Local DeepSeek | `DEEPSEEK_API_KEY` |
| Container model | `STOCKLLM_MODEL_BASE_URL`, `STOCKLLM_MODEL`, `STOCKLLM_MODEL_API_KEY` |
| Vector search | `STOCKLLM_EMBEDDING_BASE_URL`, `STOCKLLM_EMBEDDING_MODEL`, `STOCKLLM_EMBEDDING_API_KEY`, optional `STOCKLLM_EMBEDDING_VERSION` |

Embedding documents requires separate permission. Set `STOCKLLM_EMBEDDING_ALLOW_QUERY=true` only if you allow sending query text.

### Data sources

| Feature | Configuration |
| --- | --- |
| Financial statements | Direct from East Money |
| Search and disclosures | AKShare or `STOCKLLM_AKTOOLS_URL` with optional `STOCKLLM_AKTOOLS_TOKEN`. For search alone use `STOCKLLM_SEARCH_AKTOOLS_URL` and `STOCKLLM_SEARCH_AKTOOLS_TOKEN` |
| Daily bars, trading calendars and PDFs | BaoStock and pypdf. Set `STOCKLLM_PYTHON` to an absolute interpreter path or `off` |
| Screening and cache | `STOCKLLM_LIVE_POOL_SIZE` defaults to 24 companies, capped at 50 with up to 20 results. `STOCKLLM_CACHE_BUDGET_MB` defaults to 512 MiB |

### MCP

Exa and Tavily use official remote MCP endpoints and start disabled. Optionally set `STOCKLLM_EXA_API_KEY` and `STOCKLLM_TAVILY_API_KEY`, then restart the service. On desktop, quit from the tray before reopening. Without keys, provider limits for keyless access apply. Keep keys out of service URLs.

Windows builds include AKTools. Install the data plugins when running from source, or set `STOCKLLM_WITH_PYTHON_SDK=1` for Compose. The service starts on demand over local stdio without opening a port.

Financial tools must return `data_mode=live`, `truncated=false` and `data` matching the [contract](../packages/stock-data/src/contracts.ts).

For local stdio, set `STOCKLLM_MCP_STDIO` to a JSON object keyed by service name. Each entry contains an absolute `command` path, an `args` array and a `tools` array. Enter `http://localhost/stdio/service-name` in Settings. Only configure trusted programs.
