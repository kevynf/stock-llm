<div align="center">
  <img src="docs/assets/stockllm-icon.svg" width="88" height="88" alt="StockLLM logo">
  <h1>StockLLM</h1>
  <p>A personal research workspace for Chinese A-shares</p>
  <p><a href="README.md">简体中文</a> | <strong>English</strong></p>
  <p>
    <a href="https://github.com/kevynf/stock-llm/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI" src="https://github.com/kevynf/stock-llm/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <a href="https://github.com/kevynf/stock-llm/releases"><img alt="Preview" src="https://img.shields.io/github/v/release/kevynf/stock-llm?include_prereleases"></a>
    <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  </p>
</div>

StockLLM is an AI-powered investment research workspace for Chinese A-shares. It supports natural language queries, financial analysis, visual dashboards and automated monitoring.

> [!CAUTION]
> Research results are for reference only and do not constitute investment advice.

[Windows downloads](https://github.com/kevynf/stock-llm/releases) | [User guide](docs/usage.en.md) | [Deployment](docs/deployment.en.md) | [Changelog](CHANGELOG.en.md)

## Features

| Task | How it works |
| --- | --- |
| Compare companies | Statements available by a cutoff date, units and source citations |
| Screen stocks | Coverage, rankings and exclusions. Without a company list, rankings cover only a sample |
| Track changes | Chat snapshots, refreshed board tiles and scheduled reviews of financial statements or disclosures |
| Investigate a result | Follow-up questions about a selection, authorized documents, research methods and tools through Skills and MCP |

Financial statements come from East Money. BaoStock, AKShare and other providers supply prices, trading calendars and disclosures. Market data requires internet access. For open-ended questions, [connect a model](docs/usage.en.md#models-and-documents).

## Interface preview

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/assets/research-chat.png" alt="Compare where three bank stocks closed within their daily ranges over 31 trading days"><br>Research chat</td>
    <td width="50%" align="center"><img src="docs/assets/calculation-details.png" alt="Inspect the results, input data and script used in a calculation"><br>Calculation details</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/stock-research.png" alt="Daily candles, trading volume and data source for Yili over 120 days"><br>Price and volume</td>
    <td align="center"><img src="docs/assets/research-board.png" alt="Track China Merchants Bank prices and disclosures and compare return on equity across three banks"><br>Custom board</td>
  </tr>
</table>

## Quick start

### Windows client

On Windows x64, run the installer and open StockLLM from the Start menu. For portable use, extract the ZIP to a writable folder and run `StockLLM\StockLLM.exe` as a standard user. The client uses system WebView2 and bundles Bun, SQLite and data plugins. Desktop and self-hosted workspaces store data independently and do not sync.

### Run from source

Install Git, Node.js 26, pnpm 12.21 and micromamba. The commands below install PostgreSQL 16 and pgvector inside the project. For an existing database or market data plugins, see [local setup](docs/deployment.en.md#run-from-source) first.

```sh
git clone https://github.com/kevynf/stock-llm.git
cd stock-llm
pnpm bootstrap
micromamba create -p .stockllm-dev/pg -c conda-forge postgresql=16 pgvector
pnpm dev
```

Open the [local workbench](http://127.0.0.1:8768). The UI and API share one port.

### Docker Compose

Set up separate database credentials for the three roles before starting Compose v2. Follow the [Docker Compose guide](docs/deployment.en.md#docker-compose).

## Your first comparison

Connect to the internet and ask in chat.

> What was the return on equity for Kweichow Moutai (600519) and Wuliangye (000858) in the latest period both companies have reported?

Check the period in the table heading, then compare the two values. Open each citation to verify the disclosure date. To track both companies, select **净资产收益率** (Return on equity) below the table, click **存入抽屉** (Save to drawer) and drag the tile onto the [board](docs/usage.en.md#board).

## Technology stack

| Module | Technologies |
| --- | --- |
| Web | React 19, TypeScript, Vite, shadcn/ui |
| Server and agent | Fastify, Pi, SSE |
| Windows client | Electrobun, WebView2, Bun, SQLite FTS5 |
| Self-hosting | Node.js 26, PostgreSQL 16, pgvector, Drizzle |

## Documentation and contributing

The [user guide](docs/usage.en.md) covers boards, automation and permissions. See [installation and deployment](docs/deployment.en.md) for startup instructions, database settings and data sources.

Include the version, environment and steps to reproduce when reporting [issues](https://github.com/kevynf/stock-llm/issues). See the [contribution guide](CONTRIBUTING.en.md) for development and release instructions.

## License

[MIT](LICENSE)
