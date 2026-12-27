# Installation and deployment

[简体中文](deployment.md) | **English**

[Windows client](#windows-client) | [Run from source](#run-from-source) | [Docker Compose](#docker-compose) | [Configuration](#configuration)

## Windows client

### First launch

1. Download the Windows x64 portable ZIP from [Releases](https://github.com/kevynf/stock-llm/releases) and extract it to a writable local folder.
2. Run `StockLLM\StockLLM.exe` as a standard user. First launch creates a separate `workspace`.
3. Follow the [user guide](usage.en.md) to begin. Closing the window leaves scheduled tasks active in the tray by default.

### Workspace and shutdown

| Directory | Contents |
| --- | --- |
| `app/` | Application, runtimes and bundled plugins |
| `workspace/agent/` | Personal Skills, Pi files and any model keys you choose to remember |
| `workspace/data/` | Database, sessions and documents |

Keep `workspace` private. It contains personal data and credentials. Select **彻底退出** (Quit) in the tray to stop the local service and database. External services connected through `STOCKLLM_APP_URL` manage their own data.

## Run from source

Install Node.js 26 and pnpm 12.21. Run `pnpm bootstrap` at the repository root, then choose one database option.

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

Keys entered in Settings expire when the service exits by default. Remembered keys are stored by endpoint in plaintext in `workspace/agent/auth.json` for portable builds or `auth.json` under the state directory for source builds.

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

Financial tools must return `data_mode=live`, `truncated=false` and `data` matching the [contract](../packages/stock-data/src/contracts.ts).

For local stdio, set `STOCKLLM_MCP_STDIO` to a JSON object keyed by service name. Each entry contains an absolute `command` path, an `args` array and a `tools` array. Enter `http://localhost/stdio/service-name` in Settings. Only configure trusted programs.
