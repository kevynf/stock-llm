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

Run `pnpm desktop` to open the development client. Before the first check, run `pnpm --dir apps/desktop exec electrobun sync` to prepare the SDK, then `pnpm desktop:check`.

To reproduce the build in a clean Windows x64 workspace, run `pnpm bootstrap` and install micromamba, uv, CMake and MSVC.

```sh
pnpm build
pnpm --filter stockllm-server deploy --prod --frozen-lockfile --ignore-scripts --node-linker=hoisted apps/desktop/dist/server
micromamba create --yes -p apps/desktop/dist/runtime -f apps/desktop/environment.yml
uv pip install --python apps/desktop/dist/runtime/python.exe --target apps/desktop/dist/sdk --no-build -r plugins/python/requirements.txt
pnpm desktop:build
cmake -S apps/desktop/launcher -B apps/desktop/build/launcher -A x64
cmake --build apps/desktop/build/launcher --config Release
```

[GitHub Actions](.github/workflows/ci.yml) packages the root launcher and app files as `StockLLM-<version>-win-x64-portable.zip`, then verifies the plugins and directory layout before publication.

## Releases

Run `pnpm version:check` first. Pushing a new version tag triggers the build and release.

### Development preview

Keep the root version unchanged and fill in `[Unreleased]` in both changelogs. Push a next-minor preview tag such as `v0.4.0-dev.1` on the development commit. Increment the final number for each new preview.

To edit only the notes for an existing preview, select **Run workflow** in CI, choose `main`, enter the `preview` tag and enable `notes_only`. The tag must point to the same commit as main. Leaving the option off rebuilds and replaces the attachment.

### Stable release

1. Preview with `pnpm version:minor --dry-run`. Use `pnpm version:patch` or `pnpm version:major` for other release types.
2. Omit `--dry-run` to apply the change. Commit the root `package.json` and both changelogs together.
3. After merging to main, push the matching tag, such as `v0.4.0`, on the release commit.

## License

Contributions are licensed under [MIT](LICENSE).
