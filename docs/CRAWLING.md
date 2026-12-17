# Study pages for crawlers and assistants

What a program that does not run JavaScript reads at `https://singlet.bio/study/<GSE>`, what it costs, and the Cloudflare
settings that decide which crawlers may read it. Prices are Cloudflare's, read on 2026-12-17.

## What the HTML carries

`functions/study/[id].ts` answers `/study/*`. It fetches the app shell (`dist/spa.html`) from the deployment's own assets and
rewrites it with `functions/_shared/study-page.ts`:

- `<title>`, `description`, `canonical`, `og:*` and `twitter:*` for the study (the same title the app sets);
- `schema.org/Dataset` JSON-LD: name, description (the GEO abstract), identifier, URL, GEO as `sameAs` / `isBasedOn`, CC0
  licence, creators, PubMed citations, keywords, publication year, `dateModified`, and the download (the `.s1` manifest, or
  the single file while it exists; a retired study never names the legacy file);
- `<link rel="alternate" type="application/json">` to `/api/gse/<GSE>` and, for `.s1` studies, `describedby` to the study's
  Croissant record;
- in `#root`, a plain summary: title, authors, abstract (700 characters), organism, tissue, disease, assay, samples in the
  file, cells called, links to GEO and PubMed, the Python and R loaders, and the MCP connector with its address. The app
  draws over it when it starts.

| Study | Status | Head | Index |
|---|---|---|---|
| Downloadable (`DOWNLOADABLE_SQL`, in the sitemap) | 200 | its own | yes |
| In the catalog, not downloadable | 200 | its own | `noindex` (meta and `X-Robots-Tag`) |
| Withheld (`alpha_withheld`), unknown, or not a GSE accession | 404 | the shell, `noindex` | no |

The app shows the same pages as before (its "No such study" and "Being reprocessed" pages come from `/api/gse`). Other
spellings (`/study/gse138867`, a trailing slash) answer 301 to `/study/GSE138867`. When D1 fails, the plain shell goes out
with 200, as before this change.

Check a deployment:

```bash
curl -s https://singlet.bio/study/GSE138867 | grep -E '<title>|rel="canonical"|"@type":"Dataset"'
```

`scripts/smoke.sh` runs the same checks after every deploy.

## Cost

### Per page view

| | Value | Source |
|---|---|---|
| Function requests | 1 (`/study/*` was static, which is free) | `public/_routes.json` |
| D1 rows written | 0 | `loadStudyPage` only reads; `src/test/study-page.test.ts` fails on any write |
| D1 rows read | about 8 on a cache miss (gse, gse_meta and the withheld checks in one statement; gse_authors; s1_study, s1_migration, s1_flags), 0 on a hit | keyed reads |
| Edge cache | the study's facts, 30 min per data centre (5 min for a 404); the HTML itself is not cached, so a deploy never leaves a page pointing at scripts that are gone | `FACTS_TTL` |
| CPU | about 2 ms budgeted. Rendering measured 0.05 ms (2.7 KB shell, 9 KB page); the rest is the runtime's request handling | local timing |

### A full crawl every day

Pages today: 3,085 study pages (the sitemap has 3,096 URLs). Planning size: 15,000. "Bots" means crawlers each fetching every
study page once a day; every request is counted as a cache miss.

| Study pages | Bots | Requests / month | D1 rows read / month | CPU ms / month |
|---|---|---|---|---|
| 3,085 | 5 | 0.46M | 3.7M | 0.93M |
| 3,085 | 10 | 0.93M | 7.4M | 1.9M |
| 15,000 | 5 | 2.25M | 18M | 4.5M |
| 15,000 | 10 | 4.5M | 36M | 9.0M |

Workers Paid includes 10M requests and 30M CPU ms a month across Workers and Pages Functions, then $0.30 per million requests
and $0.02 per million CPU ms; D1 includes 25 billion rows read, then $0.001 per million
([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/),
[D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)). The 2026-09-27 to 10-26 cycle used 463K requests and
2.8M CPU ms (`docs/CLOUDFLARE_COST_PLAN.md`). The largest row above brings the month to about 5M requests and 12M CPU ms, inside
the allowance: **$0.00 a month** in every row. Visitors' own views of study pages are Function requests too, on the same terms.

### Options compared

| | Pages written at build time | Function with edge-cached facts (this change) | Function reading a prebuilt metadata file |
|---|---|---|---|
| Requests | static, free | 1 Function request a view | 1 Function request a view |
| D1 per view | none | ~8 rows read on a miss, none written | none |
| CPU per view | none | ~2 ms | parsing a 1 to 5 MB file in each new isolate, then ~2 ms |
| Up to date | at the next deploy (deploys follow merges, not catalog changes) | within 30 min | at the next upload of the file |
| Withdrawn study answers 404 | only after a deploy | within 30 min | only after an upload |
| Other work | the build needs D1 read access (Cloudflare's build has none today) and adds a file per study to every deployment | none | a job that writes the file to R2 |

Build-time pages are the cheapest per view but keep withdrawn studies online until a deploy, which the withdrawal rules do not
allow. The metadata file saves only the D1 reads, which cost nothing at these volumes.

### A crawler that misbehaves

Nothing on a page view writes to D1, so a crawler cannot reach the charge that made up most of the October bill. What it can
reach is requests and CPU: a crawler holding 10 requests a second for a month makes 26M requests, about $5 over the
allowance; 100 a second makes 259M, about $85. D1 reads stay inside the allowance even at 100 a second (2.1B rows).

What caps it:

1. **A rate limiting rule** (Security → WAF → Rate limiting rules; the Free plan has one rule, counted per IP over 10 s). For
   example: URI path starts with `/study/`, more than 50 requests in 10 s from one IP, Block for 10 s. One IP then makes at
   most 5 requests a second, about $1 a month over the allowance.
   [Rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/)
2. **Per-crawler blocking** in AI Crawl Control → Crawlers (Allow or Block per crawler).
3. **The billing alerts** at $10 and every $50 up to $500 (Cloudflare → Billing).
4. **A switch that needs only a deploy**: remove `"/study/*"` from `public/_routes.json` and study pages go back to the free
   static shell.

A zone Cache Rule that caches `/study/*` HTML would also stop requests reaching the Function, but Cloudflare's Pages docs warn
that the zone cache keeps serving the old HTML after a deploy, and that HTML names scripts the new deployment does not have
([Serving Pages](https://developers.cloudflare.com/pages/configuration/serving-pages/)). It is not recommended.

### Sitemap `lastmod`

`/sitemap.xml` lists every downloadable study with `<lastmod>` from `gse_meta.updated_at`. The catalog crank recomputes a
study's rollup whenever something marks it stale, including campaign publishes that change nothing a reader sees. The rollup
now keeps `updated_at` unless a rolled-up value changed (organism, tissue, disease, assay, samples, cells, file), so crawlers
that honour `lastmod` refetch only studies that changed. The write is the same row either way, so this costs nothing.

## robots.txt and AI crawlers (owner steps)

The served `robots.txt` starts with a Content Signals preamble and a block between `# BEGIN Cloudflare Managed content` and
`# END Cloudflare Managed Content` that sets `Content-Signal: search=yes,ai-train=no,use=reference` and disallows ClaudeBot,
GPTBot, Google-Extended, CCBot, Amazonbot, Applebot-Extended, GoogleOther and others. `public/robots.txt` in this repository
has none of it: Cloudflare prepends it.

**Where it comes from.** Cloudflare dashboard → the singlet.bio zone → Security → Settings → filter **Bot traffic** →
**AI Crawler and Agent access policies**, with **Enable Bot Preference Sync** on. Cloudflare adds the block when Bot Preference
Sync is on and at least one of the Search, Agent or Training policies is Block, Block on pages with ads, or (Training)
Disallow. With Bot Preference Sync on, Training = Disallow also blocks training crawlers at the edge (HTTP 403), not only in
`robots.txt`. ([Managed robots.txt](https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/),
[AI crawler policies](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/))

**To check what is on now.**

1. Security → Settings → Bot traffic → AI Crawler and Agent access policies: the value of Search, Agent and Training.
2. AI Crawl Control → Crawlers: the Action column (Allow or Block) for ClaudeBot, Claude-SearchBot, Claude-User, GPTBot,
   OAI-SearchBot, ChatGPT-User, PerplexityBot.
3. Security → Security rules → Custom rules: a rule named "AI Crawl Control" enforces the blocks.
4. AI Crawl Control → Directives: whether `robots.txt` is managed.

**To let AI crawlers read the site.** The data is CC0, so there is no licence reason to keep training crawlers out.

1. In AI Crawler and Agent access policies, set Search, Agent and Training to **Allow**. Cloudflare then serves
   `public/robots.txt` unchanged. (To keep training crawlers out but let AI search and assistants in, set only Search and
   Agent to Allow; the managed block stays, with the training crawlers in it.)
2. In AI Crawl Control → Crawlers, set the crawlers above to **Allow**.
3. Fetch `https://singlet.bio/robots.txt` and check the managed block is gone; fetch a study page with
   `curl -A "ClaudeBot" -s -o /dev/null -w '%{http_code}' https://singlet.bio/study/GSE138867` and check 200.
4. Optional, once the managed block is gone: state the signals yourself by adding
   `Content-Signal: search=yes, ai-input=yes, ai-train=yes` under `User-agent: *` in `public/robots.txt`
   ([Content Signals](https://contentsignals.org/)).

**Cost of allowing them.** Each crawler that reads every study page once a day adds about 93K Function requests a month today
(450K at 15,000 studies) and no D1 writes: the table above, $0.00 inside the allowance. AI crawlers also follow links to
`/api/gse/<GSE>` (marked `nofollow` in the summary) and other API routes; those are edge-cached for 5 minutes and read D1
only. The rate limiting rule above caps any one that misbehaves.

**Optional.** Caching → Configuration → Crawler Hints sends IndexNow notices to search engines when content changes, which
cuts their refetching ([Crawler Hints](https://developers.cloudflare.com/cache/advanced-configuration/crawler-hints/)).
