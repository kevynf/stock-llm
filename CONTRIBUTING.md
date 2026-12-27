# 参与贡献

**简体中文** | [English](CONTRIBUTING.en.md)

先按[本地运行](docs/deployment.md#本地运行)启动工作台。新增数据源或变更研究口径前，请先在 Issue 中说明需求。

## 代码结构

- [apps](apps/) 包含网页、服务端和 Windows 客户端。
- [packages](packages/) 包含共享契约、Agent、金融数据、数据库和知识库。
- [plugins/python](plugins/python/) 封装第三方 SDK，[skills](skills/) 存放研究方法。

## 提交改动

1. 每个 PR 聚焦一个问题，说明影响和验证结果。界面变更附截图，数据变更说明迁移方式。
2. 同步更新中英文文档。用户可见变更写入两份更新日志的 [Unreleased](CHANGELOG.md#unreleased)。
3. 运行 `pnpm check` 和 `pnpm build`。涉及桌面端时，另做[桌面检查](#桌面开发与打包)。
4. 检查差异和新增文件，移除凭据与私人资料。提交信息遵循 Conventional Commits。

## 桌面开发与打包

运行 `pnpm desktop` 打开开发客户端。首次检查前运行 `pnpm --dir apps/desktop exec electrobun sync` 准备 SDK，再运行 `pnpm desktop:check`。

在干净的 Windows x64 工作区复现构建时，先运行 `pnpm bootstrap`，并准备 micromamba、uv、CMake 和 MSVC。

```sh
pnpm build
pnpm --filter stockllm-server deploy --prod --frozen-lockfile --ignore-scripts --node-linker=hoisted apps/desktop/dist/server
micromamba create --yes -p apps/desktop/dist/runtime -f apps/desktop/environment.yml
uv pip install --python apps/desktop/dist/runtime/python.exe --target apps/desktop/dist/sdk --no-build -r plugins/python/requirements.txt
pnpm desktop:build
cmake -S apps/desktop/launcher -B apps/desktop/build/launcher -A x64
cmake --build apps/desktop/build/launcher --config Release
```

[GitHub Actions](.github/workflows/ci.yml) 将根目录启动器和应用文件打成 `StockLLM-<版本>-win-x64-portable.zip`，校验插件和目录后发布。

## 发布

先运行 `pnpm version:check`。推送新版本标签会触发构建和发布。

### 开发预览版

保持根版本号不变，确保两份更新日志的 `[Unreleased]` 非空。在开发提交上推送下一功能版本的预览标签，如 `v0.4.0-dev.1`，后续递增末尾序号。

只更新现有预览版的说明时，在 CI 的 **Run workflow** 中选择 `main`，填写 `preview` 并勾选 `notes_only`。标签必须与主线指向同一提交。未勾选时会重新构建并替换附件。

### 正式版

1. 运行 `pnpm version:minor --dry-run` 预览。补丁或主版本改用 `pnpm version:patch` 或 `pnpm version:major`。
2. 去掉 `--dry-run` 执行升版，将根目录的 `package.json` 和两份日志一起提交。
3. 合入主线后，在发布提交上推送对应标签，如 `v0.4.0`。

## 许可证

贡献适用 [MIT 许可证](LICENSE)。
