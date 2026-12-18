<div align="center">
  <img src="docs/assets/stockllm-icon.svg" width="88" height="88" alt="StockLLM 标志">
  <h1>StockLLM</h1>
  <p><strong>在对话中核对依据，在看板上跟踪指标，用自动化持续复核。</strong></p>
  <p>
    <a href="README.md">简体中文</a> |
    <a href="README.en.md">English</a>
  </p>
</div>

StockLLM 是个人 A 股研究工作台。可以按日期比较多家公司的盈利、现金流和价格表现，沿着引用查看当时的依据，再从对话创建定期复核任务。

> [!CAUTION]
> 本项目仅用于辅助研究和学习，不构成投资建议，不提供自动交易、收益承诺或个性化财富管理服务。

## 本地启动

准备 Node.js 26 和 pnpm 12.21。数据库可以交给启动器通过 Docker 运行，需先启动 Docker 并能获取 `pgvector/pgvector:pg16` 镜像。也可以[直接使用本机 PostgreSQL 16 和 pgvector](docs/deployment.md#本地运行)。

在仓库根目录运行以下命令，然后打开 [StockLLM](http://127.0.0.1:5173)。

```sh
pnpm bootstrap
pnpm dev
```

使用示例数据、直连财报接口都无需模型密钥或 Python。使用默认日线、交易日历、公告目录或 PDF 解析时，先准备 uv，再运行 `pnpm plugin:install`。

## 试一次研究

1. 在对话中选择「示例」，输入 `生成两张磁贴，600519 近三个月 K 线 4×2；000858 净资产收益率 2×2`。
2. 核对引用，将磁贴存入抽屉。在「自由看板」中拖出磁贴，调整位置和大小。看板会刷新数据，对话保留原始快照。
3. 在「设置」连接模型后，可选中行情区间追问，或在对话里创建定期复核任务。核对资料权限、试跑并确认后，保持应用服务运行以执行计划。

未指定公司时，真实筛选只覆盖有限样本。比较结果前请核对范围、日期与单位。启用外部模型和工具前，请先确认允许发送的资料。

## 更多信息

[配置与部署](docs/deployment.md) · [Windows 客户端](docs/deployment.md#windows-客户端) · [参与贡献](CONTRIBUTING.md) · [更新日志](CHANGELOG.md) · [MIT 许可证](LICENSE)
