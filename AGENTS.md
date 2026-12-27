# AGENTS.md

StockLLM is a personal research workbench for Chinese A-shares. The browser and Windows clients share a React UI. Fastify runs research jobs, the Pi agent, and market data modules in one process using Node.js or the desktop client's bundled Bun runtime.

## Getting started

- Check `git status --short` and review relevant diffs first. Preserve existing changes and edit only the files needed for the task.
- Use pnpm and project-local tools from the repository root. Run `pnpm bootstrap` on first setup and after lockfile changes. Use Node.js 26 and pnpm 12.21 when possible.
- Check for running services before starting new ones. Use `pnpm dev` for integration work. Fastify serves the API and Vite hot reload on port 8768. See [Run from source](docs/deployment.en.md#run-from-source) for database setup.
- On Windows, hide background process consoles. Open desktop windows only for interactive work. Stop only processes started for the current task.

## Code structure

- `apps/web/src` composes pages from feature components. Share validation, requests, cache invalidation, and error handling across equivalent actions. Prefer the shadcn/ui Base Nova components in `components/ui`.
- `apps/server/src/routes.ts` registers routes. `research` orchestrates runs, `automation` manages schedules and reviews, `genui` produces tiles and snapshots for chat and the board, and `board` manages the drawer and layout.
- `packages/contracts` defines shared types. When changing an API, check server validation, frontend consumers, and replay of saved snapshots.
- `packages/agent` manages Pi sessions, models, and tools. The app loads research methods from `skills/` at runtime.
- `packages/stock-data/src` routes queries by capability. Put adapters in `providers/` and sampling and scoring in `screening/`. `apps/server/src/market.ts` selects providers according to each run's permissions. Keep `plugins/python` limited to optional SDK wrappers.
- `packages/database` manages Drizzle migrations and PostgreSQL connections. Use the `app` schema for application data and `market_cache` for rebuildable market data. `packages/knowledge` handles documents, retrieval, and memory.
- `apps/desktop` manages Electrobun windows, the system tray, and local service connections. Implement user workflows in the web app.

## Code review rules

- Report query failures clearly. Never fill gaps with fabricated data.
- For historical research, use only versions publicly available by the cutoff date. Preserve sources, reporting periods, disclosure times, and units. Derive charts and evidence summaries for a selected price range from the same slice of the original snapshot.
- Validate model output, security identifiers in scope, document access, MCP permissions, and tool budgets on the server. Models may only propose drafts for write operations. Board refreshes must not reuse temporary chat permissions.
- Before creating an automation, verify that the trial matches the current draft revision. Trials and incomplete runs must not advance the comparison baseline. Check the lease and task revision before saving results.
- Keep credentials and private research out of the repository, logs, and screenshots. Preserve local environment files, original documents, sessions, and database volumes.

## Verification and delivery

- Run `pnpm check` after TypeScript changes. Run `pnpm build` for build, dependency, or cross-package changes. For desktop changes, also run `pnpm desktop:check`. Prepare the SDK with `pnpm --dir apps/desktop exec electrobun sync` before the first desktop check.
- For UI changes, verify affected interactions, keyboard access, narrow layouts, and failure states. Use an isolated data directory for live integration checks and verify sources and timestamps.
- Maintain public documentation in matching Chinese (`*.md`) and English (`*.en.md`) pairs. Align sections and link to the reader's language. Check local links, commands, and paths. Run `pnpm version:check` after changelog edits. Bump versions only when explicitly asked to prepare a release. Pushing a new version tag triggers publication.
- Before committing, run `git diff --check` and review new files. Report which checks ran and what remains unverified. Follow the [contribution guide](CONTRIBUTING.en.md) for commits and pull requests.
