<div align="center">
  <img src="docs/assets/stockllm-icon.svg" width="88" height="88" alt="StockLLM logo">
  <h1>StockLLM</h1>
  <p><strong>Check evidence in chat, track metrics on a board and schedule follow-up research.</strong></p>
  <p>
    <a href="README.md">简体中文</a> |
    <a href="README.en.md">English</a>
  </p>
</div>

StockLLM is a personal A-share research workspace. Compare companies at a chosen date, inspect the evidence behind a result, and turn a conversation into a recurring review.

> [!CAUTION]
> StockLLM is for research and education only. It is not investment advice and does not provide automated trading, return guarantees, or personalized wealth-management services.

## Run locally

Use Node.js 26 and pnpm 12.21. For the database, start Docker with access to `pgvector/pgvector:pg16`, or [set up PostgreSQL 16 with pgvector](docs/deployment.md#本地运行) locally. Run these commands from the repository root.

```sh
pnpm bootstrap
pnpm dev
```

Open [StockLLM](http://127.0.0.1:5173). Sample data and direct financial statement queries work without a model key or Python. For the default daily prices, trading calendar, disclosure listings and PDF support, install uv and run `pnpm plugin:install`.

## Try a research workflow

1. Choose sample data (示例) in chat. Enter `生成两张磁贴，600519 近三个月 K 线 4×2；000858 净资产收益率 2×2` to display a chart and a financial metric.
2. Check the evidence and save a tile to the drawer. Drag it onto the board (自由看板). The board refreshes its data while the chat keeps the original snapshot.
3. Connect a model in Settings (设置) for open-ended questions. Create a recurring review in chat, check its data access, run a trial and confirm. Scheduling requires a running server.

Live screening uses a limited sample unless you supply a list. Check dates, coverage and units before comparing results. Review what a model or external tool may receive before granting access.

## Guides

[Configuration and deployment](docs/deployment.md) · [Windows client](docs/deployment.md#windows-客户端) · [Contributing](CONTRIBUTING.md#english) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
