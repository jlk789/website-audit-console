/* global process, console, fetch, URL, AbortSignal, setTimeout */
// Step 2 analysis for the content-model project. Reads every site's data.db from the research crawl
// (read-only), sorts each site's URLs into page types by path, and reports how common each type is.
// With --cms it also fetches up to 3 already-crawled pages per site to detect the CMS and framework.
//
// Usage: node research/content-model/analyze.mjs [--data <folder>] [--cms] [--max-seconds <n>]
// Each site's read and CMS check are cached in <data>/analysis/cache, so an interrupted or
// time-limited run continues where it stopped; the page-type rules are applied fresh every run.
// Default data folder: ~/webmastery-research/content-model. Output: <data>/analysis/.
// Needs Node 22.13 or later (built-in node:sqlite); no npm packages.
import { mkdirSync, readdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
const dataRoot = path.resolve(
  args.includes('--data')
    ? args[args.indexOf('--data') + 1]
    : path.join(homedir(), 'webmastery-research', 'content-model'),
);
const detectCms = args.includes('--cms');
/** Stop reading after this many seconds; a second run continues from the cache. */
const maxSeconds = args.includes('--max-seconds')
  ? Number(args[args.indexOf('--max-seconds') + 1])
  : Infinity;
const outDir = path.join(dataRoot, 'analysis');
const USER_AGENT =
  'webmastery-console research crawl (+https://github.com/jlk789/website-audit-console)';
/** A site with fewer URLs than this is reported as low coverage and left out of prevalence. */
const MIN_URLS = 20;

// ---------- page-type rules: first match wins, on the path after any locale prefix ----------

const LANGS = new Set(
  'en fr de es it pt nl sv da no nb fi pl ja jp ko kr zh cn tw ru tr cs he ar th vi uk hu ro el br mx au ca gb us in sg nz za eu id ms hi'.split(
    ' ',
  ),
);
/** "fr", "en-gb", "pt_br": a known language or region, optionally with a 2-letter region. */
const isLocale = (seg) => {
  const m = /^([a-z]{2})(?:[-_]([a-z]{2}))?$/.exec(seg);
  return Boolean(m && LANGS.has(m[1]));
};

/** True if the first segment matches. */
const top = (re) => (s) => re.test(s[0] ?? '');
/** True if any segment matches. */
const anySeg = (re) => (s) => s.some((x) => re.test(x));
/** True if a folder segment matches (not the page's own slug), or a one-segment path does. */
const dirSeg = (re) => (s) =>
  s.length === 1 ? re.test(s[0]) : s.slice(0, -1).some((x) => re.test(x));
const either =
  (...tests) =>
  (s) =>
    tests.some((t) => t(s));

// Stems cover English plus the French, German, Italian, Spanish and Portuguese section names seen in the sample.
const RULES = [
  ['home', (s) => s.length === 0 || (s.length === 1 && /^(home|homepage|index)$/.test(s[0]))],
  [
    'AI-readable pages (llms.txt, llm-info)',
    top(/^(llms(-full)?\.txt|llms|llm-info|ai-info|for-ai|for-llms)$/),
  ],
  [
    'files (PDF and media)',
    anySeg(/\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif|svg|webp|mp4)$|^wp-content$|^uploads$/),
  ],
  [
    'docs (reserved)',
    top(/^(docs?|documentation|developers?|dev|api|api-reference|reference|sdks?)$/),
  ],
  ['help center (reserved)', top(/^(help|support|kb|knowledge-?base|help-?center|faqs?)$/)],
  [
    'legal and trust',
    top(
      /legal|privacy|^terms|^tos$|cookie|gdpr|^dpa$|security|trust|compliance|accessibility|sub-?processors|acceptable-use|^policies$|impressum|^imprint$|mentions-legales/,
    ),
  ],
  [
    'comparison',
    either(
      top(
        /^(compare|comparisons?|vs|versus|alternatives?|competitors?|switch)$|^compare-|-alternatives?$/,
      ),
      (s) => s.length === 1 && /(^|-)(vs|versus)(-|$)/.test(s[0]),
    ),
  ],
  [
    'pricing',
    top(
      /^(pricing|plans?|prices?|plans-and-pricing|pricing-plans|preise|tarifs|prezzi|precios|precos)$/,
    ),
  ],
  [
    'integrations',
    either(
      top(/integration|^apps?$|marketplace|^connectors?$|ecosystem|app-directory|^mcp$/),
      (s) => /^partners?$/.test(s[0]) && s.some((x) => /integration|^apps$/.test(x)),
    ),
  ],
  [
    'customer stories',
    either(
      top(
        /customer|case-stud|stories|testimonial|^clients?$|^clienti$|^clientes$|^kunden|temoignages|^reviews$|hall-of-f/,
      ),
      dirSeg(/^(case-stud(y|ies)|customer-stor(y|ies)|success-stor(y|ies))$/),
    ),
  ],
  [
    'authors and contributors',
    top(/^(authors?|contributors?|contributors-listing|writers?|people|experts?-network)$/),
  ],
  [
    'blog',
    either(
      top(/blog|^articles?$|insights$|^journal$|^magazine$|^perspectives?$|^topics$/),
      (s) => /^(resources?|learn)$/.test(s[0]) && s.some((x) => /^(blog|articles)$/.test(x)),
    ),
  ],
  ['press and news', top(/press|newsroom|^news$|media-coverage|^media$/)],
  [
    'glossary and what-is pages',
    either(dirSeg(/glossar|glossaire|glosario|glossario|dictionary|^what-is$/), (s) =>
      /^what-is-/.test(s.at(-1) ?? ''),
    ),
  ],
  ['templates', dirSeg(/template/)],
  [
    'tools and calculators',
    either(
      top(/^tools?$|toolbox|calculator|generator|grader|^free-tools$/),
      dirSeg(/calculator|generator/),
    ),
  ],
  [
    'webinars, events and media',
    dirSeg(
      /webinar|webinaire|^events?$|^events?-|-events?$|veranstaltung|evenement|^eventi$|summit|conference|podcast|^videos?$|streaming|on-demand|^speakers$/,
    ),
  ],
  [
    'resources',
    top(
      /resource|ressource|ressourcen|risorse|recursos|library|learn|guide|^e-?books?$|white-?papers?|reports?$|research|academy|university|^hub$|toolkit|^answers$/,
    ),
  ],
  [
    'changelog and product updates',
    top(
      /changelog|release-notes|whats-new|product-(updates|announcements|releases?|news)|^roadmap$|^changes$|^updates$/,
    ),
  ],
  ['industries', dirSeg(/^industr|^verticals?$|branchen|secteurs|settori/)],
  [
    'roles and teams',
    either(dirSeg(/^(roles?|teams|departments|by-role|by-team)$/), top(/^for-|^for$/)),
  ],
  [
    'solutions and use cases',
    top(
      /solution|losungen|loesungen|soluzioni|soluciones|use-?cases?|^why|^enterprise$|small-business|^smb$|^startups?$|mid-market/,
    ),
  ],
  [
    'product and features',
    top(
      /^products?$|^features?$|platform|plateforme|plattform|plataforma|piattaforma|capabilit|how-it-works|^tour$|product-tours?|^modules?$|^(ai|ia|ki)$|^agents?$|^workflows?$|^mobile$|^open-source$/,
    ),
  ],
  [
    'services and training',
    top(/services|implementation|onboarding|^training$|consulting|certifi/),
  ],
  [
    'conversion',
    top(
      /demo|trial|sign-?up|^register$|^start$|get-started|^try|contact|talk-to-sales|^sales$|quote|^lp$|^landing|^go$|^offers?$|promo|thank-you|^campaigns?$|referral|newsletter|subscribe|^downloads?$/,
    ),
  ],
  ['partners', top(/partner|partenaire|socios|affiliate|reseller|^agencies$|^experts$/)],
  ['careers', top(/career|^jobs?$|^join|karriere|carrieres/)],
  [
    'company',
    top(
      /^about|^company$|^team$|meet-the-team|leadership|investor|^brand$|award|recognition|^esg$|impact|diversity|culture|mission|a-propos|uber-uns|ueber-uns|chi-siamo|^sobre|unternehmen|entreprise|azienda/,
    ),
  ],
  ['community', top(/community|forum|champions|user-groups|ambassadors/)],
  ['app and login', top(/^(login|log-in|sign-?in|app|account|dashboard|auth)$/)],
  [
    'site utilities (search, sitemap)',
    top(/^(search|sitemap|site-map|404|not-found|preferences|unsubscribe)$/),
  ],
  ['comparison-style slug elsewhere', anySeg(/(^|-)(vs|versus)(-|$)/)],
  ['root-level page, unclassified', (s) => s.length === 1],
];
const OTHER = 'other, unclassified';
export const TYPES = [...RULES.map(([name]) => name), OTHER];

/** Splits a URL into its locale (or null) and lower-case path segments. */
function splitPath(url) {
  const segs = new URL(url).pathname
    .toLowerCase()
    .replace(/\.(html?|php|aspx?)$/, '')
    .split('/')
    .filter(Boolean)
    .map((s) => decodeURIComponentSafe(s));
  const locale = segs.length > 0 && isLocale(segs[0]) ? segs.shift() : null;
  return { locale, segs };
}
function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
const classify = (segs) => (RULES.find(([, test]) => test(segs)) ?? [OTHER])[0];

// ---------- CMS and framework fingerprints ----------

const CMS_SIGNS = [
  ['WordPress', /\/wp-content\/|\/wp-includes\/|<meta[^>]+generator[^>]+wordpress/i],
  ['Webflow', /data-wf-site|data-wf-page|website-files\.com|<meta[^>]+generator[^>]+webflow/i],
  ['Contentful', /ctfassets\.net/i],
  ['Sanity', /cdn\.sanity\.io/i],
  ['HubSpot CMS', /\/_hcms\/|hs-sites\.com|<meta[^>]+generator[^>]+hubspot/i],
  ['Drupal', /<meta[^>]+generator[^>]+drupal|\/sites\/default\/files\/|drupal-settings-json/i],
  ['Contentstack', /contentstack\.(io|com)/i],
  ['Storyblok', /a\.storyblok\.com/i],
  ['Prismic', /images\.prismic\.io|cdn\.prismic\.io/i],
  ['DatoCMS', /datocms-assets\.com/i],
  ['Builder.io', /cdn\.builder\.io/i],
  ['Framer', /framerusercontent\.com|<meta[^>]+generator[^>]+framer/i],
  ['Kontent.ai', /kc-usercontent\.com/i],
  ['Hygraph', /graphassets\.com|media\.graphcms\.com/i],
  ['Adobe Experience Manager', /\/etc\.clientlibs\/|\/content\/dam\//i],
  ['Sitecore', /\/-\/media\/|sitecore-jss/i],
  ['Ghost', /<meta[^>]+generator[^>]+ghost/i],
  ['Wix', /wixstatic\.com/i],
  [
    'Squarespace',
    /static1\.squarespace\.com|squarespace-cdn\.com|<meta[^>]+generator[^>]+squarespace/i,
  ],
];
const FRAMEWORK_SIGNS = [
  ['Next.js', /\/_next\/static|__NEXT_DATA__|self\.__next_f/],
  ['Gatsby', /___gatsby|\/page-data\//],
  ['Nuxt', /__NUXT__|\/_nuxt\//],
  ['Astro', /astro-island|\/_astro\//],
  ['SvelteKit', /\/_app\/immutable\//],
  ['Remix', /__remixContext/],
];
const HOST_HEADERS = [
  ['Vercel', 'x-vercel-id'],
  ['Netlify', 'x-nf-request-id'],
  ['WP Engine', 'wpe-backend'],
  ['Pantheon', 'x-pantheon-styx-hostname'],
  ['Kinsta', 'x-kinsta-cache'],
];

async function fingerprint(url) {
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    const html = (await response.text()).slice(0, 2_000_000);
    const headers = response.headers;
    const poweredBy = `${headers.get('x-powered-by') ?? ''} ${headers.get('x-generator') ?? ''}`;
    const text = `${html} ${poweredBy}`;
    return {
      url,
      status: response.status,
      cms: CMS_SIGNS.filter(([, re]) => re.test(text)).map(([name]) => name),
      framework: FRAMEWORK_SIGNS.filter(([, re]) => re.test(html)).map(([name]) => name),
      host: HOST_HEADERS.filter(([, h]) => headers.has(h)).map(([name]) => name),
    };
  } catch (error) {
    return { url, status: null, cms: [], framework: [], host: [], error: String(error) };
  }
}

// ---------- read each site (cached, so a long run can be split into short ones) ----------

const bareHost = (host) => host.replace(/^www\./, '');
const cacheDir = path.join(outDir, 'cache');

/** Changes whenever the site's database does, so a cached read is only reused for the same data. */
function dbStamp(folder) {
  const parts = ['data.db', 'data.db-wal'].map((f) => {
    const file = path.join(folder, f);
    return existsSync(file) ? `${statSync(file).size}:${statSync(file).mtimeMs}` : '-';
  });
  return parts.join('|');
}

/** Reads what the analysis needs from one site's data.db, or the cached copy of that read. */
function loadRaw(name) {
  const folder = path.join(dataRoot, name);
  const stamp = dbStamp(folder);
  const cacheFile = path.join(cacheDir, 'raw', `${name}.json`);
  if (existsSync(cacheFile)) {
    const cached = JSON.parse(readFileSync(cacheFile, 'utf8'));
    if (cached.stamp === stamp) return { raw: cached, fromCache: true };
  }
  const db = new DatabaseSync(path.join(folder, 'data.db'), { readOnly: true });
  let raw;
  try {
    const site = db.prepare('SELECT id, site_url FROM properties ORDER BY id LIMIT 1').get();
    const crawl = db
      .prepare(
        `SELECT id, status FROM crawls WHERE property_id = ?
          ORDER BY (status = 'finished') DESC, started_at DESC LIMIT 1`,
      )
      .get(site.id);
    raw = { stamp, siteUrl: site.site_url, crawlStatus: crawl ? crawl.status : 'none' };
    if (crawl) {
      const host = bareHost(new URL(site.site_url).host);
      const files = db
        .prepare('SELECT COUNT(*) AS n, SUM(status = 200) AS ok FROM sitemaps WHERE crawl_id = ?')
        .get(crawl.id);
      const sitemapUrls = db
        .prepare('SELECT DISTINCT url FROM sitemap_urls WHERE crawl_id = ?')
        .all(crawl.id)
        .map((r) => r.url);
      const pages = db
        .prepare(
          `SELECT url, status, content_type AS contentType FROM pages
            WHERE crawl_id = ? ORDER BY depth IS NULL, depth, url`,
        )
        .all(crawl.id);
      const ok = pages.filter((p) => p.status === 200);
      const all = new Set();
      for (const url of [...sitemapUrls, ...ok.map((p) => p.url)]) {
        try {
          const u = new URL(url);
          if (bareHost(u.host) === host) all.add(`${u.origin}${u.pathname}`);
        } catch {
          /* not a URL */
        }
      }
      Object.assign(raw, {
        sitemapFiles: Number(files.n),
        sitemapFilesOk: Number(files.ok ?? 0),
        sitemapUrls: sitemapUrls.length,
        pagesOk: ok.length,
        pagesBlocked: pages.filter((p) => p.status === 403 || p.status === 429).length,
        okPages: ok.map((p) => ({ url: p.url, contentType: p.contentType })),
        urls: [...all],
      });
    }
  } finally {
    db.close();
  }
  mkdirSync(path.dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(raw));
  return { raw, fromCache: false };
}

/** Sorts one site's URLs into page types. Cheap, so it always runs with the current rules. */
function analyseSite(name, raw) {
  const urls = raw.urls ?? [];
  const counts = Object.fromEntries(TYPES.map((t) => [t, 0]));
  const indexes = Object.fromEntries(TYPES.map((t) => [t, 0]));
  const examples = {};
  const sections = {};
  const unclassified = {};
  const locales = new Set();
  for (const url of urls) {
    const { locale, segs } = splitPath(url);
    if (locale) locales.add(locale);
    const type = classify(segs);
    counts[type]++;
    if (segs.length <= 1) indexes[type]++;
    examples[type] ??= [];
    if (examples[type].length < 3) examples[type].push(url);
    const key = `${type}|${segs[0] ?? '/'}`;
    sections[key] = (sections[key] ?? 0) + 1;
    if (type === OTHER || type === 'root-level page, unclassified') {
      unclassified[segs[0]] = (unclassified[segs[0]] ?? 0) + 1;
    }
  }
  return {
    site: name,
    siteUrl: raw.siteUrl,
    crawlStatus: raw.crawlStatus,
    sitemapFiles: raw.sitemapFiles ?? 0,
    sitemapFilesOk: raw.sitemapFilesOk ?? 0,
    sitemapCapped: (raw.sitemapFiles ?? 0) >= 200,
    sitemapUrls: raw.sitemapUrls ?? 0,
    pagesOk: raw.pagesOk ?? 0,
    pagesBlocked: raw.pagesBlocked ?? 0,
    urls: urls.length,
    usable: urls.length >= MIN_URLS,
    locales: [...locales].sort(),
    counts,
    indexes,
    examples,
    sections,
    unclassified,
    okPages: raw.okPages ?? [],
  };
}

/** Detects one site's CMS from up to 3 pages the crawl already fetched; cached per site. */
async function siteCms(site) {
  const cacheFile = path.join(cacheDir, 'cms', `${site.site}.json`);
  if (existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, 'utf8'));
  const html = site.okPages.filter((p) => /html/i.test(p.contentType ?? ''));
  const pick = (type) =>
    html.find((p) => {
      const { segs } = splitPath(p.url);
      return segs.length > 1 && classify(segs) === type;
    });
  const chosen = [
    html.find((p) => splitPath(p.url).segs.length === 0) ?? html[0],
    pick('blog'),
    pick('customer stories') ?? pick('product and features') ?? pick('resources'),
  ].filter(Boolean);
  const results = [];
  for (const page of chosen) {
    results.push(await fingerprint(page.url));
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  mkdirSync(path.dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(results));
  return results;
}

// ---------- summarise ----------

const quantile = (sorted, q) =>
  sorted.length === 0
    ? 0
    : sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1) + 0.5))];
const csv = (rows) =>
  rows
    .map((row) =>
      row
        .map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v))
        .join(','),
    )
    .join('\n') + '\n';

async function main() {
  if (!existsSync(dataRoot)) throw new Error(`No data folder at ${dataRoot}`);
  const folders = readdirSync(dataRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(dataRoot, d.name, 'data.db')))
    .map((d) => d.name)
    .sort();
  const started = Date.now();
  const timeLeft = () => (Date.now() - started) / 1000 < maxSeconds;
  const sites = [];
  let pending = 0;
  for (const name of folders) {
    if (!timeLeft()) {
      pending++;
      continue;
    }
    try {
      const { raw, fromCache } = loadRaw(name);
      if (!fromCache) console.log(`Read ${name}`);
      sites.push(analyseSite(name, raw));
    } catch (error) {
      console.error(
        `${name}: could not be read (${error instanceof Error ? error.message : error})`,
      );
    }
  }
  const usable = sites.filter((s) => s.usable);

  if (detectCms) {
    for (const site of usable) {
      if (!existsSync(path.join(cacheDir, 'cms', `${site.site}.json`)) && !timeLeft()) {
        pending++;
        continue;
      }
      site.cms = await siteCms(site);
    }
  }
  if (pending > 0) {
    console.log(
      `${pending} step(s) left after ${maxSeconds}s. Run the same command again to continue.`,
    );
    return;
  }

  const typeRows = TYPES.map((type) => {
    const having = usable.filter((s) => s.counts[type] > 0);
    const n = having.map((s) => s.counts[type]).sort((a, b) => a - b);
    const indexOnly = having.filter((s) => s.counts[type] === s.indexes[type]).length;
    const sectionNames = {};
    for (const s of having) {
      for (const [key, count] of Object.entries(s.sections)) {
        const [t, seg] = key.split('|');
        if (t === type && count > 0) sectionNames[seg] = (sectionNames[seg] ?? 0) + 1;
      }
    }
    const topSections = Object.entries(sectionNames)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([seg, k]) => `/${seg === '/' ? '' : seg} (${k})`)
      .join(' ');
    const examples = having.slice(0, 3).flatMap((s) => (s.examples[type] ?? []).slice(0, 1));
    return {
      type,
      sites: having.length,
      prevalence: usable.length ? having.length / usable.length : 0,
      median: quantile(n, 0.5),
      p75: quantile(n, 0.75),
      max: n.at(-1) ?? 0,
      indexOnly,
      topSections,
      examples,
    };
  }).sort((a, b) => b.prevalence - a.prevalence || b.median - a.median);

  const unclassified = {};
  for (const s of usable) {
    for (const [seg, count] of Object.entries(s.unclassified)) {
      unclassified[seg] ??= { sites: 0, urls: 0 };
      unclassified[seg].sites++;
      unclassified[seg].urls += count;
    }
  }
  const unclassifiedRows = Object.entries(unclassified).sort(
    (a, b) => b[1].sites - a[1].sites || b[1].urls - a[1].urls,
  );

  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    path.join(outDir, 'page-types.csv'),
    csv([
      [
        'type',
        'sites_with',
        'prevalence',
        'median_urls',
        'p75_urls',
        'max_urls',
        'sites_index_only',
        'top_sections',
        'examples',
      ],
      ...typeRows.map((r) => [
        r.type,
        r.sites,
        r.prevalence.toFixed(2),
        r.median,
        r.p75,
        r.max,
        r.indexOnly,
        r.topSections,
        r.examples.join(' '),
      ]),
    ]),
  );
  writeFileSync(
    path.join(outDir, 'site-matrix.csv'),
    csv([
      [
        'site',
        'site_url',
        'usable',
        'urls',
        'sitemap_urls',
        'sitemap_files_ok',
        'sitemap_capped',
        'pages_ok',
        'pages_blocked',
        'locales',
        'cms',
        'framework',
        'host',
        ...TYPES,
      ],
      ...sites.map((s) => {
        const cms = [...new Set((s.cms ?? []).flatMap((c) => c.cms))].join(' / ');
        const fw = [...new Set((s.cms ?? []).flatMap((c) => c.framework))].join(' / ');
        const host = [...new Set((s.cms ?? []).flatMap((c) => c.host))].join(' / ');
        return [
          s.site,
          s.siteUrl,
          s.usable,
          s.urls,
          s.sitemapUrls,
          `${s.sitemapFilesOk}/${s.sitemapFiles}`,
          s.sitemapCapped,
          s.pagesOk,
          s.pagesBlocked,
          s.locales.join(' '),
          cms,
          fw,
          host,
          ...TYPES.map((t) => s.counts[t]),
        ];
      }),
    ]),
  );
  writeFileSync(
    path.join(outDir, 'unclassified-sections.csv'),
    csv([
      ['first_path_segment', 'sites', 'urls'],
      ...unclassifiedRows.map(([seg, v]) => [seg, v.sites, v.urls]),
    ]),
  );
  if (detectCms) {
    writeFileSync(
      path.join(outDir, 'cms.csv'),
      csv([
        ['site', 'url', 'status', 'cms', 'framework', 'host', 'error'],
        ...usable.flatMap((s) =>
          (s.cms ?? []).map((c) => [
            s.site,
            c.url,
            c.status ?? '',
            c.cms.join(' / '),
            c.framework.join(' / '),
            c.host.join(' / '),
            c.error ?? '',
          ]),
        ),
      ]),
    );
  }
  writeFileSync(
    path.join(outDir, 'results.json'),
    JSON.stringify(
      { generatedAt: new Date().toISOString(), minUrls: MIN_URLS, types: typeRows, sites },
      (key, value) => (key === 'okPages' ? undefined : value),
      2,
    ),
  );

  const low = sites.filter((s) => !s.usable);
  const localized = usable.filter((s) => s.locales.length > 0).length;
  const lines = [
    '# Page types across B2B SaaS marketing sites',
    '',
    `Generated ${new Date().toISOString().slice(0, 10)} from ${sites.length} crawled sites. ${usable.length} have at least ${MIN_URLS} URLs and are counted; ${low.length} are left out as blocked or low coverage.`,
    '',
    `${localized} of ${usable.length} counted sites (${usable.length ? Math.round((100 * localized) / usable.length) : 0}%) use locale folders such as /fr/ or /en-gb/.`,
    '',
    '| Page type | Sites | Share | Median URLs | p75 | Max | Top sections (sites) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...typeRows.map(
      (r) =>
        `| ${r.type} | ${r.sites} | ${Math.round(r.prevalence * 100)}% | ${r.median} | ${r.p75} | ${r.max} | ${r.topSections} |`,
    ),
    '',
    '## Most common unclassified first path segments',
    '',
    '| Segment | Sites | URLs |',
    '| --- | --- | --- |',
    ...unclassifiedRows.slice(0, 30).map(([seg, v]) => `| /${seg} | ${v.sites} | ${v.urls} |`),
    '',
    '## Left out',
    '',
    ...(low.length
      ? low.map(
          (s) =>
            `- ${s.site}: ${s.urls} URLs, ${s.pagesBlocked} pages blocked (403/429), sitemap files ${s.sitemapFilesOk}/${s.sitemapFiles} readable`,
        )
      : ['- none']),
    '',
  ];
  writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n'));
  console.log(
    `Wrote ${outDir}: summary.md, page-types.csv, site-matrix.csv, unclassified-sections.csv${detectCms ? ', cms.csv' : ''}, results.json`,
  );
}

await main();
