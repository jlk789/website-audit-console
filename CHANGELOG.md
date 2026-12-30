# Changelog

## 0.1.0 (2026-11-06)

The first release: a local-first website audit you run from the command line or from Claude Desktop.

### Commands

- `init`: writes the config and creates the local SQLite database for one site.
- `connect google`: connects Google Search Console, read-only, with your own OAuth client or a service account.
- `sync`: downloads 16 months of Search Console history the first time, then only new days. It records the anonymised-query share and days that hit the row cap, and continues where it stopped after Ctrl+C.
- `crawl`: a polite crawler that obeys robots.txt and records every redirect hop, robots.txt, sitemaps, canonicals, links and host probes. It continues an unfinished crawl.
- `audit`: runs 31 checks and ranks the findings by value at stake × expected yield × certainty ÷ effort. Site-breaking problems come first, and each finding is marked new, persisting or resolved.
- `mcp`: an MCP server for Claude Desktop.

### Checks

31 checks in four groups:

- Redirects (6)
- Hosts and 404s (6)
- Indexing (14)
- Search performance (5)

Every finding stores the queries that reproduce its numbers. A check that needs data you haven't connected, or more history than you have, is listed as skipped with the reason. See [docs/v0.1-plan.md](docs/v0.1-plan.md) for the full list.

### Claude Desktop tools

- `whats_wrong`
- `explain_finding`
- `plan_sprint`: findings that one change fixes count once.
- `query_data`: read-only.
- `audit_status`
- `run_audit`: runs in the background.

Text written by third parties, such as search queries and page content, is returned in marked untrusted-data blocks.
