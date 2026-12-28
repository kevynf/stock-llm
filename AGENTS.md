# AGENTS.md

StockLLM is a personal research workbench for Chinese A-shares. The browser and Windows clients share a React UI. Fastify runs research jobs, the Pi agent, and market data modules in one process using Node.js or the desktop client's bundled Bun runtime.

## Getting started

- Check `git status --short` and review relevant diffs first. Preserve existing changes and edit only the files needed for the task.
- Use pnpm and project-local tools from the repository root. Run `pnpm bootstrap` on first setup and after lockfile changes. Use Node.js 26 and pnpm 12.21 when possible.
- Check for running services first. Use `pnpm dev` for the [web app](docs/deployment.en.md#run-from-source) on port 8768. `pnpm desktop` starts its own Bun service and SQLite workspace in `.stockllm-desktop/`.
- On Windows, hide background process consoles. Open desktop windows only for interactive work. Stop only processes started for the current task.

## Code structure

- `apps/web/src` composes pages from feature components. Share validation, requests, cache invalidation, and error handling across equivalent actions. Prefer the shadcn/ui Base Nova components in `components/ui`.
- `apps/server/src/routes.ts` registers routes. `research` orchestrates runs, `automation` manages schedules and reviews, `genui` produces tiles and snapshots for chat and the board, and `board` manages the drawer and layout.
- `packages/contracts` defines shared types. When changing an API, check server validation, frontend consumers, and replay of saved snapshots.
- `packages/agent` loads Pi sessions, models and MCP tools on demand. Keep Skill discovery independent of session startup.
- `packages/stock-data/src` routes queries by capability. Put adapters in `providers/` and sampling and scoring in `screening/`. `apps/server/src/market.ts` selects providers according to each run's permissions. Keep `plugins/python` limited to optional SDK wrappers.
- `packages/database` implements the storage contract in `packages/contracts/src/storage.ts`. Desktop uses SQLite (`stockllm.db` and `market.db`). Node.js uses PostgreSQL (`app` and `market_cache`) with Drizzle migrations. Keep business logic shared and verify both adapters. `packages/knowledge` handles documents, retrieval and memory.
- `apps/desktop` owns Electrobun windows, the tray and the local service lifecycle. Keep installed and portable [workspaces](docs/deployment.en.md#workspace-and-shutdown) separate. Implement user workflows in the web app.

## Code review rules

- Report query failures clearly. Never fill gaps with fabricated data.
- For historical research, use only versions publicly available by the cutoff date. Preserve sources, reporting periods, disclosure times, and units. Derive charts and evidence summaries for a selected price range from the same slice of the original snapshot.
- Validate model output, security identifiers in scope, document access, MCP permissions, and tool budgets on the server. Models may only propose drafts for write operations. Board refreshes must not reuse temporary chat permissions.
- Before creating an automation, verify that the trial matches the current draft revision. Trials and incomplete runs must not advance the comparison baseline. Check the lease and task revision before saving results.
- Keep credentials and private research out of the repository, logs, and screenshots. Preserve local environment files, original documents, sessions, and database volumes.

## Verification and delivery

- Run `pnpm check` after TypeScript changes. Run `pnpm build` for build, dependency, or cross-package changes. For desktop changes, also run `pnpm desktop:check`. Prepare the SDK with `pnpm --dir apps/desktop exec electrobun sync` before the first desktop check.
- For UI changes, verify affected interactions, keyboard access, narrow layouts, and failure states. Use an isolated data directory for live integration checks and verify sources and timestamps.
- Maintain public documentation in matching Chinese (`*.md`) and English (`*.en.md`) pairs. Align sections and link to the reader's language. Check local links, commands, and paths. Run `pnpm version:check` after changelog edits. Bump versions only when explicitly asked to prepare a release.
- Before committing, run `git diff --check` and review new files. Report which checks ran and what remains unverified. Follow the [contribution guide](CONTRIBUTING.en.md) for commits and pull requests.

## Release workflow

- Prepare or publish a release only when explicitly requested. Verify the intended commit, version, working tree, and existing tags and releases before taking action.
- Treat version tags as immutable annotated references. Never force-move a published tag or replace its target; use a new dev.N tag for a new preview commit. Preserve existing tag targets.
- Generate version notes with a tool from structured commits, pull requests, or existing changelogs; do not hand-write substitutes. Use the same generated content for tag annotation and release notes. Report missing details instead of inventing them; validate the version with scripts/version.mjs.
- Require test, dev-environment, version, and archive-content checks to pass. Stage the new release as a draft, upload artifacts, and verify the commit, version, notes, and SHA-256 before publishing. Serialize per version and make retries safe and idempotent.
- Use the CI workflow's default `verify` mode for Windows builds without a release. Use separate clean Windows runners to verify the portable ZIP and installer EXE against their SHA-256 files. Check startup, UI, API and shutdown for each edition, plus uninstall and data retention.
- A version tag stages a draft. Publish only the verified draft via manual dispatch from `main` in `publish` mode with `tag` and `stage_run`.
- Pin third-party GitHub Actions to reviewed full commit SHAs when changing the release workflow. If a required check or safeguard is missing, fails, or cannot be verified, stop and report the gap rather than assuming the current workflow provides it.
