# Changelog

[简体中文](CHANGELOG.md) | **English**

## [Unreleased]

## [0.4.0] - 2026-12-31

### Research workbench

- **Web search** — Enable Exa or Tavily in MCP settings and authorize search and page extraction separately.
- **Built-in AKTools MCP** — Enable interface search, parameter descriptions and data queries in MCP settings. The service starts on demand.
- **Research chat** — Compare companies for the same reporting period, check sources and disclosure dates, and ask about a selected price range.
- **Conversation files** — Manage files in each conversation, restore earlier versions or copy files to another conversation. Deleted conversations and files stay in the trash for 30 days.
- **Script calculations** — The agent can write scripts to analyze daily prices across stocks. Open a calculation source to inspect the sample and script or replay it using a saved market snapshot.
- **Board** — Save metrics and charts from chat to the drawer, then drag them onto the board. The board refreshes while chat preserves the original snapshot.
- **Automation** — Schedule recurring reviews or disclosure tracking in chat. Run a trial before confirming. Incomplete data leaves the last valid result intact.
- **Stock screening** — Review strategy and metric rankings, ties and reasons for exclusions. Reuse the strategy for future reviews.
- **Knowledge and tools** — Search authorized PDFs, Markdown and text files. Extend research methods and tools with Skills and MCP.
- **Interface** — Counts and status messages appear separately from action labels. On narrow screens, citation summaries appear below the title so the source and page number are easier to check.

### Windows client

- Choose a per-user installer or portable ZIP. Each uses its own SQLite workspace. Uninstalling preserves your data.
- Choose Simplified Chinese or English in setup, customize the installation folder and shortcuts, and optionally launch after installation.
- A separate splash screen animates while the local service and WebView2 start. Window and tray icons adapt to light and dark themes.
- Restoring the workbench from the system tray reuses the window and preserves the current page and unsent input.
- The client loads the Agent runtime on demand and wakes the worker when a task arrives.

### Fixed

- Centered the send icon and kept the input area in place when submitting a question.
- Fixed unresponsive Windows tray commands and aligned the window and sidebar icons.
- Fixed a database shutdown timeout when quitting during a board refresh.

## [0.3.0] - 2026-10-23

### Added

- Reuse locally cached data for repeated same-day research.
- Show verification progress and elapsed and estimated remaining time per company.
- Show startup stages.
- Send system notifications when research finishes or fails.
- Check for updates and browse version history in a collapsible panel at the bottom of Settings.
- Inspect storage usage and clear selected data in Settings.

### Changed

- Refresh market data more frequently during trading hours and avoid repeated full-market requests after closing.
- Leave the stock code blank on the company research page.
- Load research history faster.

### Fixed

- Resolve a desktop startup error when connecting to the local service.
- Restore missing revenue growth for some companies.
- Fix errors opening run logs from Settings.

## [0.2.0] - 2026-08-07

### Added

- Queue research in the background.
- Resume unfinished tasks after restart.
- Reconnect to ongoing progress streams.
- Retain conversation context for follow-up questions.
- Export diagnostic bundles from the desktop client.

### Changed

- Share one interface specification between the UI and local service.
- Limit the length of chat history, news and web content used in conversations.
- Write cache updates through temporary files and refetch corrupted entries.

### Fixed

- Keep research status and progress records in sync.
- Refresh the UI after switching tasks or cancelling requests.

## [0.1.2] - 2026-08-06

### Changed

- Explain failures separately for each data source.
