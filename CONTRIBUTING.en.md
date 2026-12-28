# Contributing

[简体中文](CONTRIBUTING.md) | **English**

[Run the workbench locally](docs/deployment.en.md#run-from-source). Discuss new data sources or changes to research methodology in an issue first.

## Repository layout

- [apps](apps/) contains the web UI, server and Windows client.
- [packages](packages/) contains shared contracts, agent, market data, database and knowledge modules.
- [plugins/python](plugins/python/) wraps third-party SDKs. [skills](skills/) contains research methods.

## Submit changes

1. Keep each PR focused. Describe the impact and verification. Include screenshots for UI changes and migration steps for data changes.
2. Update both language versions of the docs. Record user-visible changes under [Unreleased](CHANGELOG.en.md#unreleased) in both changelogs.
3. Run `pnpm check` and `pnpm build`. For desktop changes, also run the [desktop checks](#desktop-development-and-packaging).
4. Review the diff and new files for credentials and private data. Use Conventional Commits.

## Desktop development and packaging

Run `pnpm desktop` to start the development client. It uses Bun and a separate `.stockllm-desktop/` workspace. It does not require `pnpm dev` or PostgreSQL.

Before the first check, run `pnpm --dir apps/desktop exec electrobun sync` to prepare the SDK, then `pnpm desktop:check`.

To reproduce the build in a clean Windows x64 workspace, run `pnpm bootstrap` and install micromamba, uv, CMake, MSVC and Inno Setup.

```sh
pnpm build
pnpm --filter stockllm-server deploy --prod --frozen-lockfile --ignore-scripts --node-linker=hoisted apps/desktop/dist/server
micromamba create --yes -p apps/desktop/dist/runtime -f apps/desktop/environment.yml
uv pip install --python apps/desktop/dist/runtime/python.exe --target apps/desktop/dist/sdk --no-build -r plugins/python/requirements.txt
pnpm desktop:build
cmake -S apps/desktop/launcher -B apps/desktop/build/launcher -A x64
cmake --build apps/desktop/build/launcher --config Release
```

[GitHub Actions](.github/workflows/ci.yml) builds the portable ZIP and single-file EXE installer from the same application files.

In **Actions → CI → Run workflow**, select `verify` and leave `tag` and `stage_run` blank. CI checks each edition on its own Windows runner. Download `StockLLM-Windows-x64` from the run page. This mode creates no tag or draft release.

## Releases

Proceed only when a release is explicitly requested. Check the working tree, intended commit, local and remote tags, and [Releases](https://github.com/kevynf/stock-llm/releases). Never move a published tag.

Repository administrators can restrict updates and deletions with a ruleset for `v*` tags. CI can detect changes but cannot prevent external rewrites.

### Prepare the version

- **Preview** — Keep the root version unchanged and fill in `[Unreleased]` in both changelogs. Use `vX.Y.0-dev.N` for the next minor version and increment the sequence for each new commit.
- **Stable** — Preview with `pnpm version:minor --dry-run`. Use `version:patch` or `version:major` as appropriate. Omit `--dry-run` to apply. Commit the root `package.json` and both changelogs together.

### Stage a draft

Run `pnpm version:check`. Generate notes with `node scripts/version.mjs notes <tag>` at the intended commit. Use the generated text verbatim for the annotated tag, including Markdown headings. In Bash, set `TAG` to the confirmed new version tag before running these commands.

```bash
notes=$(node scripts/version.mjs notes "$TAG") &&
  git tag -a --cleanup=verbatim -m "$notes" "$TAG" HEAD &&
  git push origin "refs/tags/$TAG"
```

A new tag stages a draft only. CI uploads the portable ZIP, installer EXE and their SHA-256 files. Separate Windows runners verify downloads, startup, UI, API and shutdown. The installer job also checks that uninstalling preserves the workspace. Rerun failed jobs only. Investigate mismatches without replacing assets.

### Publish

Review the draft and verification results. In **Actions → CI → Run workflow**, select the `main` branch and `publish` mode, then enter the exact `tag` and the successful tag push run ID in `stage_run`. This publishes the verified draft. Missing or expired verification records block publication.

## License

Contributions are licensed under [MIT](LICENSE).
