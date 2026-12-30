<div align="center">
  <img src="docs/assets/stockllm-icon.svg" width="88" height="88" alt="StockLLM 标志">
  <h1>StockLLM</h1>
  <p>个人 A 股研究工作台</p>
  <p><strong>简体中文</strong> | <a href="README.en.md">English</a></p>
  <p>
    <a href="https://github.com/kevynf/stock-llm/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI" src="https://github.com/kevynf/stock-llm/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <a href="https://github.com/kevynf/stock-llm/releases"><img alt="预发行版" src="https://img.shields.io/github/v/release/kevynf/stock-llm?include_prereleases"></a>
    <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  </p>
</div>

StockLLM 是一款面向 A 股市场的 AI 投研工作台，支持自然语言研究、财务分析、可视化看板与自动化跟踪。

> [!CAUTION]
> 研究结果仅供参考，不构成投资建议。

[下载 Windows 客户端](https://github.com/kevynf/stock-llm/releases) | [使用指南](docs/usage.md) | [安装与部署](docs/deployment.md) | [更新日志](CHANGELOG.md)

## 主要功能

| 任务 | 功能 |
| --- | --- |
| 比较公司 | 按截止日期核对已披露的财报、指标单位和原始引用 |
| 筛选股票 | 样本范围、排名和排除原因。未指定公司时只对样本排名 |
| 跟踪变化 | 对话保留原始快照，看板定期刷新，自动化按计划复核财报或公告 |
| 深入分析 | 选区追问、授权文档检索，以及通过 Skills 和 MCP 接入的研究方法与工具 |

财报来自东方财富，行情、交易日历和公告通过 BaoStock、AKShare 等获取。市场数据需要联网。开放式问答需要[连接模型](docs/usage.md#模型与资料)。

## 界面预览

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/assets/research-chat.png" alt="对比三家银行最近 31 个交易日的收盘位置"><br>研究对话</td>
    <td width="50%" align="center"><img src="docs/assets/calculation-details.png" alt="查看计算结果、输入数据和执行脚本"><br>计算依据</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/stock-research.png" alt="伊利股份近 120 天的日 K 线、成交量和数据来源"><br>个股行情</td>
    <td align="center"><img src="docs/assets/research-board.png" alt="跟踪招商银行行情和公告，对比三家银行的净资产收益率"><br>自由看板</td>
  </tr>
</table>

## 快速开始

### Windows 客户端

Windows x64 用户可运行安装版 EXE，从开始菜单打开工作台。使用便携版时，完整解压 ZIP 到可写目录，运行 `StockLLM\StockLLM.exe`。客户端使用系统 WebView2，内置 Bun、SQLite 和数据插件。桌面版和自托管版各自保存数据，互不同步。

### 从源码运行

准备 Git、Node.js 26、pnpm 12.21 和 micromamba。以下命令在项目内安装 PostgreSQL 16 和 pgvector。使用已有数据库或需要行情插件时，请先看[本地运行](docs/deployment.md#本地运行)。

```sh
git clone https://github.com/kevynf/stock-llm.git
cd stock-llm
pnpm bootstrap
micromamba create -p .stockllm-dev/pg -c conda-forge postgresql=16 pgvector
pnpm dev
```

打开[本地工作台](http://127.0.0.1:8768)。网页和 API 共用端口。

### Docker Compose

使用 Compose v2 部署前，先为数据库配置三组独立凭据。完整命令见 [Docker Compose 部署](docs/deployment.md#docker-compose-部署)。

## 第一次财报比较

联网后，在对话中输入以下问题。

> 贵州茅台（600519）和五粮液（000858）最近一个共同报告期的净资产收益率分别是多少？

先看表头的报告期，再看两家公司的净资产收益率。点击引用，核对各自的披露日期。要持续跟踪这两家公司，可在表格下方选择「净资产收益率」，点击「存入抽屉」，再将磁贴拖到[自由看板](docs/usage.md#自由看板)。

## 技术栈

| 模块 | 技术 |
| --- | --- |
| Web | React 19、TypeScript、Vite、shadcn/ui |
| 服务端与 Agent | Fastify、Pi、SSE |
| Windows 客户端 | Electrobun、WebView2、Bun、SQLite FTS5 |
| 自托管 | Node.js 26、PostgreSQL 16、pgvector、Drizzle |

## 文档与贡献

[使用指南](docs/usage.md) 介绍看板、自动化与资料权限。[安装与部署](docs/deployment.md) 说明如何启动服务、配置数据库和接入数据源。

在 [Issues](https://github.com/kevynf/stock-llm/issues) 反馈问题时，请附版本、运行环境和复现步骤。开发与发布流程见[贡献指南](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)
