# Research crawl: content model for B2B SaaS marketing sites

Not part of the console or its npm package. This folder runs the console, unchanged, against
78 B2B SaaS marketing sites to gather evidence for step 2 of a separate project: a canonical
content model for B2B SaaS marketing sites (which page types they publish, and how often).

## What it does

- `sites.txt`: the 78 sites, from JK's site search sample of Oct 23, 2026.
- `resolve-origin.mjs`: finds the origin each site redirects to (`prophix.com` to
  `https://www.prophix.com/`), because a crawl stays on one exact origin.
- `crawl-sites.ps1`: for each site, `init` and `crawl --max-pages 200` with its own `--home`
  folder under `%USERPROFILE%\webmastery-research\content-model\<site>\`. Skips finished sites,
  continues an unfinished crawl, and logs each run to `run-log.csv` there.

Each site's `data.db` then holds what the analysis needs: every sitemap and sitemap URL, and
for up to 200 pages the status, title, H1, canonical and links. No checks, no audits and no
Search Console are run against these sites.

## Being polite

The console's crawler obeys robots.txt, sends an honest user agent, and runs 2 requests at a
time. 200 pages per site is enough to see each site's page types without a full crawl.

## Run it

From the repo root in PowerShell, after `npm run build`:

    .\research\content-model\crawl-sites.ps1

Stop with Ctrl+C at any time; run the same command again to continue.

## Analyse it

After the crawl (or part-way through: it reads whatever is there), in PowerShell from the repo root:

    node research\content-model\analyze.mjs --cms

`analyze.mjs` opens every site's `data.db` read-only, sorts each site's URLs (sitemap URLs plus
pages that answered 200) into page types by their path, and writes to
`%USERPROFILE%\webmastery-research\content-model\analysis\`:

- `summary.md`: each page type's share of sites, median and largest URL counts, and the section
  names sites use for it; the most common unclassified sections; and the sites left out.
- `page-types.csv`, `site-matrix.csv` (site by type), `unclassified-sections.csv`, `results.json`.
- With `--cms`: `cms.csv`. It fetches up to 3 pages per site that the crawl already fetched
  (home, a blog post, one other) and looks for CMS, framework and host fingerprints. A site
  that answers 403 is recorded as such and not retried.

Each site's read and CMS check are cached in `analysis\cache\`, so a stopped run continues where it left off; `--max-seconds <n>` stops a run on purpose. Rules are re-applied on every run.

It needs Node 22.13 or later (built-in `node:sqlite`) and no npm packages. Sites with fewer than
20 URLs are left out of the shares and listed as blocked or low coverage.

## Known gaps

- The console records no CMS fingerprint, so `analyze.mjs --cms` detects it separately.
- Some sites block automated visits (Ada, Buildertrend, Clio, Personio and PandaDoc did in
  October). Their rows in `run-log.csv` or empty databases show it.

See `docs/decisions.md`, 2026-12-01, for why this is done this way.
