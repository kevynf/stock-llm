# User guide

[简体中文](usage.md) | **English**

This guide follows one metric, return on equity (ROE), for Kweichow Moutai (600519) and Wuliangye (000858). If you haven’t started StockLLM, see [installation and deployment](deployment.en.md).

## Compare two companies

1. Select **公司比较** (Company comparison), add both companies, enter “Compare return on equity” and click **开始比较** (Start comparison).
2. Check the reporting period and units. StockLLM prefers the latest period both companies have reported. If no common period is available, review each disclosure separately.
3. Open the citations to check disclosure dates. To reconstruct what was known on a specific date, set **截止日期** (Cutoff date) and repeat the comparison.

The **reporting period** describes the period covered by a statement. The **cutoff date** limits the information available. An annual report published in April is excluded from a review dated the preceding March.

If you haven’t chosen companies yet, start with **股票筛选** (Stock screening). Without a list, rankings cover only a sample. Check coverage and exclusions, then keep the company list fixed across dates.

## Board

Select **净资产收益率** (ROE) below the table and click **存入抽屉** (Save to drawer). Open **自由看板** (Board) and drag the tile to a free space or click to place it automatically. You can also describe a chart in the drawer, click **生成** (Generate) and place it yourself.

| View | Data |
| --- | --- |
| Original chat | Snapshot from the original review |
| Financial tiles | Saved query refreshed every five minutes |
| Watchlist and activity | Refreshed every minute |

The board uses default sources without inheriting temporary MCP permissions from chat. If results differ, compare the sources, reporting periods and refresh times.

## Automation

In chat, enter “每周五下午三点半比较 600519 和 000858 的净资产收益率” to compare the same companies’ ROE each Friday at 15:30.

1. Check the companies, Beijing time and document permissions, then select **试跑** (Trial).
2. Open **查看试跑结果** (View trial results). Supply missing information and repeat the trial after any edits.
3. Click **确认创建** (Confirm). Trials do not send regular notifications or replace the last valid review.

Leave StockLLM running for scheduled tasks. The Windows client stays in the tray by default when you close its window. Missed runs are combined into one catch-up run.

## Models and documents

Built-in sources support statement queries and company comparisons. For questions such as “What might explain the difference?”, enter the endpoint, model ID and key under **设置 → 模型与权限** (Settings → Model and permissions). Save and test the connection.

Keys expire when the service exits by default. Selecting **记住密钥** (Remember key) saves the key in plaintext locally. For unattended runs, consider [environment variables](deployment.en.md#models-and-search).

Attach files for the current chat. For repeated use, import PDFs, Markdown or text into the knowledge base with personal, chat or task scope. Review which excerpts and preferences may be shared before enabling external models.

## Conversation files and calculations

Open the folder in the conversation header. Each conversation has its own directory for UTF-8 text, Markdown, CSV, TSV, JSON and JavaScript files up to 2 MiB each. The agent can read and update these files and may send their contents to the model. The last ten previous versions are retained. Load and save an earlier version to restore it. Changes to the automatically loaded `AGENTS.md` require confirmation.

The agent can inspect datasets and available functions, then run inline JavaScript or a workspace script in QuickJS. Scripts can use simple-statistics without direct access to the network or host files.

The agent can fetch daily prices for multiple stocks at once and inspect each company’s full dataset. Earlier history is stored separately from the study period. Each bar’s `prevClose` gives the previous trading day’s actual close, including on the first day in the window. Missing values are null. Scripts can compare integer prices in `ticks` and divide by the dataset’s `price_scale` to recover the original prices in yuan.

Expand the window details to check lookback periods, follow-up periods, missing dates and whether the script read the requested window rows. Eligible days still need to pass the script’s filters to count as samples.

Answers can reference individual values from a calculation. Cited records can appear in a sortable table. If the answer already contains a table, select **查看计算依据** (View calculation details). If the run has a single calculation and the answer does not cite it, select **查看本轮计算** (View this run’s calculation). The source list contains every calculation.

Select a column heading to sort or expand a cell to inspect the samples. Numbers and percentages sort by value, with missing entries last. Changing the display order preserves the original result and the values cited in the answer.

Open the calculation source to see the script, result, library version and functions used. Replay is available for market data snapshots. Runs using knowledge, memory, MCP or prior selections are excluded. Restore changed input files or dependencies to their original versions before replaying. A matching result confirms reproducibility. Check the formula and assumptions separately.

The service removes the temporary run directory on completion, failure or cancellation. After an interruption, it reclaims abandoned directories at startup and hourly once their leases expire. Conversation files, cited scripts and research results remain available.

Copying files between conversations or confirming an automation creates independent copies of the current files. Trials and scheduled runs have read-only access. Removing an automation keeps its conversation. Restore deleted conversations from Trash in the sidebar within 30 days or empty Trash manually.

## Skills and MCP

- **Web search** — Edit Exa or Tavily under Settings → MCP, select search or page extraction tools, enable the service and authorize MCP for the research run. The provider receives queries and URLs. Keyless access is rate limited. Tool discovery only checks the catalog.
- **Built-in AKTools** — Edit AKTools under Settings → MCP, discover and select tools, then enable and save. No endpoint is needed. Reserving `get_data` for stock search prevents direct model calls to it. Authorize MCP separately for each chat or task.
- **Reuse research methods** — Import a `SKILL.md` with `name` and `description` under Settings → Skills. The limit is 32 KiB. See [built-in methods](../skills/).
- **Connect external tools** — Add a trusted service under Settings → MCP. Discover and save read-only tools, then enable MCP for the review. Recheck scheduled tasks and repeat the trial if permissions change. [MCP configuration](deployment.en.md#mcp)
