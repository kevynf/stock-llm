# 参与贡献

[English](#english) · [本地运行](docs/deployment.md#本地运行) · [代码结构](AGENTS.md#代码结构)

提交问题前请先搜索已有 Issue。新增数据源、变更数据结构或研究口径时，请先在 Issue 里说明场景和预期结果。

## 提交改动

- 一次 PR 聚焦一个问题。说明变更原因、影响范围和验证结果。界面改动附截图，涉及数据或接口时说明兼容性与迁移方式。
- 在仓库根目录运行 `pnpm check` 和 `pnpm build`。涉及桌面端时另运行 `pnpm desktop:check`。回归检查应可重复，避免依赖实时行情或模型。
- 使用 Conventional Commits。把用户能感知的变化写入[更新日志](CHANGELOG.md#unreleased)的 `[Unreleased]`。按需使用「新增」「变更」「修复」等三级标题，条目用列表，续行缩进两格。升级需要额外操作时写清步骤。
- 提交前检查改动和截图，移除密钥、研究记录、私有文档和诊断导出。中英文入口涉及相同行为时同步更新。

## 发布

1. 运行 `pnpm version:check` 校验日志。用 `pnpm version:minor --dry-run` 预览下一次功能发布。补丁和主版本分别使用 `version:patch` 和 `version:major`。
2. 去掉 `--dry-run` 执行一次。脚本更新根目录 `package.json`，按北京时间将待发布条目归入新版本并清空 `[Unreleased]`。检查差异后一起提交，合入主分支。
3. 在对应的发布提交上创建并推送与版本一致的标签，例如 `git tag v0.4.0` 和 `git push origin v0.4.0`。只有新推送的正式版本标签触发发布。CI 通过后构建 Windows 客户端，使用该版本的日志作为 GitHub Release 说明。

脚本只处理 `x.y.z` 正式版本，不提交、不打标签、不推送。构建失败可重跑原工作流。已发布版本的修正使用新版本号。

## English

Search existing issues first. Discuss new data sources, schema changes and research semantics before implementation. See [local setup](docs/deployment.md#本地运行) and the [repository layout](AGENTS.md#代码结构).

Keep each PR focused. Describe the change, its impact and verification. Include screenshots for UI changes and migration details for storage or API changes. Run `pnpm check`, `pnpm build` and, for desktop changes, `pnpm desktop:check`. Use reproducible inputs for regression checks.

Use Conventional Commits. Record user-visible changes under [Unreleased](CHANGELOG.md#unreleased) and keep both README files in sync. Exclude credentials, private research, documents and diagnostic exports from commits and screenshots.

Run `pnpm version:check` to validate the changelog. Preview a release with `pnpm version:minor --dry-run` (or `patch` / `major`). Omit `--dry-run` to update the root version and date the release notes. Commit both files together. Pushing a new matching `vX.Y.Z` tag on the release commit starts CI and publishes the Windows client with those notes after all checks pass.

提交的贡献适用 [MIT 许可证](LICENSE)。Contributions are licensed under the [MIT license](LICENSE).
