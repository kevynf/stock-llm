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

运行 `pnpm desktop` 启动开发客户端。它使用 Bun 和独立的 `.stockllm-desktop/` 工作区，无需提前启动 `pnpm dev` 或 PostgreSQL。

首次检查前运行 `pnpm --dir apps/desktop exec electrobun sync` 准备 SDK，再运行 `pnpm desktop:check`。

在干净的 Windows x64 工作区复现构建时，先运行 `pnpm bootstrap`，并准备 micromamba、uv、CMake、MSVC 和 Inno Setup。

```sh
pnpm build
pnpm --filter stockllm-server deploy --prod --frozen-lockfile --ignore-scripts --node-linker=hoisted apps/desktop/dist/server
micromamba create --yes -p apps/desktop/dist/runtime -f apps/desktop/environment.yml
uv pip install --python apps/desktop/dist/runtime/python.exe --target apps/desktop/dist/sdk --no-build -r plugins/python/requirements.txt
pnpm desktop:build
cmake -S apps/desktop/launcher -B apps/desktop/build/launcher -A x64
cmake --build apps/desktop/build/launcher --config Release
```

[GitHub Actions](.github/workflows/ci.yml) 使用同一份程序文件生成便携 ZIP 和单文件安装 EXE。

在 **Actions → CI → Run workflow** 选择 `verify`，留空 `tag` 和 `stage_run`。CI 会为每种版本分配独立的 Windows 环境进行验收。可从运行页面下载 `StockLLM-Windows-x64`，此流程不会创建标签或发布草稿。

## 发布

仅在明确要求发布时操作。先确认工作区干净、目标提交正确，检查本地与远端标签和 [Releases](https://github.com/kevynf/stock-llm/releases)。已发布的标签不可移动。

仓库管理员可为 `v*` 标签启用限制更新和删除的规则集。CI 只能检测标签变化，不能阻止外部改写。

### 准备版本

- **预览版**　保留根版本号，填写两份更新日志的 `[Unreleased]`。下一功能版使用 `vX.Y.0-dev.N`，每个新提交递增序号。
- **正式版**　先运行 `pnpm version:minor --dry-run` 预览，补丁或主版本改用 `version:patch` 或 `version:major`。去掉 `--dry-run` 升版，将根目录 `package.json` 和两份日志一起提交。

### 创建草稿

运行 `pnpm version:check`。在目标提交上，用 `node scripts/version.mjs notes <标签>` 生成说明。检查成功后将原文作为附注标签的消息，保留 Markdown 标题。以下命令使用 Bash，`TAG` 须指向已确认的新版本号。

```bash
notes=$(node scripts/version.mjs notes "$TAG") &&
  git tag -a --cleanup=verbatim -m "$notes" "$TAG" HEAD &&
  git push origin "refs/tags/$TAG"
```

推送新标签只创建草稿。CI 上传便携 ZIP、安装 EXE 和各自的 SHA-256 校验文件。两台 Windows runner 分别校验下载文件、启动、界面、API 和退出。安装版还需确认卸载后保留工作区。失败时仅重跑失败的任务。摘要或附件不一致时停止并排查，不覆盖已有附件。

### 公开发布

核对草稿和验收结果。在 **Actions → CI → Run workflow** 选择 `main` 分支和 `publish` 模式，填写标签 `tag` 和成功的标签推送运行编号 `stage_run`。此操作会公开已验收的草稿。验收记录缺失或过期时不能发布。

## 许可证

贡献适用 [MIT 许可证](LICENSE)。
