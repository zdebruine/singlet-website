/**
 * The HTML of /study/<GSE> as a program that does not run JavaScript reads it (functions/study/[id].ts).
 *
 * The app shell (dist/spa.html) carries the home page's title, description and canonical. For a study the site serves, this swaps in
 * the study's own head (title, description, canonical, Open Graph, schema.org/Dataset JSON-LD) and puts a short plain-HTML summary in
 * #root, which the app replaces when it starts (src/main.tsx renders into #root with createRoot).
 *
 * The facts come from one study's catalog rows: gse, gse_meta, gse_authors and the .s1 state (a handful of keyed reads, no writes),
 * under the same rules as the rest of the site: a withheld study is not found (./withdrawals), cells are cells called in the file's
 * approved samples (gse_meta.n_usable_cells), and a retired study names only its .s1 manifest (./file-facts). Pure functions apart
 * from `loadStudyPage`.
 */
import { compact, whole } from "./home-totals";
import { safeList } from "./json";
import { downloadUrl, studyS1 } from "./file-facts";
import { getS1State } from "./s1-catalog";
import { DOWNLOADABLE_SQL } from "./search-core";
import { organismToCommon } from "./vocab";
import { studyWithheldSql } from "./withdrawals";

export const SITE = "https://singlet.bio";
export const MCP_URL = `${SITE}/mcp`;
const SITE_NAME = "singlet.bio";
const GEO = (gse: string) => `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${gse}`;
const PUBMED = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
const CC0 = "https://creativecommons.org/publicdomain/zero/1.0/";

/** Bump when the facts below change shape: it is part of the edge-cache key of functions/study/[id].ts. */
export const STUDY_PAGE_VERSION = "1";

export interface StudyFacts {
  gse: string;
  title: string | null;
  abstract: string | null;
  organisms: string[];
  tissues: string[];
  diseases: string[];
  assays: string[];
  samples: number | null;
  cells: number | null;
  year: number | null;
  authors: string | null;
  pubmed_ids: string[];
  /** The file a visitor downloads: the .s1 manifest, or the single file while it exists. Null when there is none. */
  download_url: string | null;
  s1: boolean;
  /** In the sitemap and counted on the home page (DOWNLOADABLE_SQL). Other served studies get their head but `noindex`. */
  indexable: boolean;
  updated_at: string | null;
}

/** What the page shows: a study, or the app shell with a 404 (unknown or withheld; the app says which). */
export type StudyPage = { kind: "study"; facts: StudyFacts } | { kind: "missing"; gse: string };

const list = (v: unknown) => safeList(v).map((s) => s.trim()).filter(Boolean);
/** Groups written when nothing better is known (catalog-refresh.ts): they say nothing about the study. */
const PLACEHOLDER = /^(other|other \/ unspecified|unspecified|unknown)$/i;
const groups = (v: unknown) => list(v).filter((g) => !PLACEHOLDER.test(g));
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * One study's facts for its page. Reads: one row of gse joined to gse_meta with the withheld and downloadable tests, one of
 * gse_authors, and the two keyed .s1 reads of getS1State. Never writes. Throws on a database error (the caller serves the plain shell).
 */
export async function loadStudyPage(db: D1Database, gse: string): Promise<StudyPage> {
  const row = await db
    .prepare(
      `SELECT g.id, g.title, g.abstract, g.pubmed_ids, g.r2_bundle_key, g.submitted_date,
              m.organisms, m.organism_primary, m.tissue_groups, m.disease_groups, m.assay_families,
              m.n_usable_samples, m.n_usable_cells, m.year, m.updated_at,
              ${studyWithheldSql("g.id")} AS withheld,
              CASE WHEN m.gse_id IS NOT NULL AND ${DOWNLOADABLE_SQL} THEN 1 ELSE 0 END AS downloadable
         FROM gse g LEFT JOIN gse_meta m ON m.gse_id = g.id
        WHERE g.id = ?`
    )
    .bind(gse)
    .first<Record<string, unknown>>();
  if (!row || Number(row.withheld)) return { kind: "missing", gse };

  const [authors, s1] = await Promise.all([
    db
      .prepare(`SELECT authors FROM gse_authors WHERE gse_id = ?`)
      .bind(gse)
      .first<{ authors: string | null }>()
      .catch(() => null),
    getS1State(db, gse).catch(() => null),
  ]);
  const s1Block = s1 ? studyS1(gse, s1) : null;
  const organisms = list(row.organisms);
  if (!organisms.length && typeof row.organism_primary === "string" && row.organism_primary) organisms.push(row.organism_primary);
  const submitted = typeof row.submitted_date === "string" ? Number(row.submitted_date.slice(0, 4)) : NaN;
  return {
    kind: "study",
    facts: {
      gse,
      title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : null,
      abstract: typeof row.abstract === "string" && row.abstract.trim() ? row.abstract.trim() : null,
      organisms,
      tissues: groups(row.tissue_groups),
      diseases: groups(row.disease_groups),
      assays: groups(row.assay_families),
      samples: num(row.n_usable_samples),
      cells: num(row.n_usable_cells),
      year: num(row.year) ?? (Number.isFinite(submitted) && submitted > 1990 ? submitted : null),
      authors: authors?.authors?.trim() || null,
      pubmed_ids: list(row.pubmed_ids).filter((p) => /^\d+$/.test(p)),
      download_url: downloadUrl(gse, s1Block, typeof row.r2_bundle_key === "string" && row.r2_bundle_key !== ""),
      s1: !!s1Block,
      indexable: Number(row.downloadable) === 1,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    },
  };
}

// ── rendering ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** "Human, mouse" from scientific names, as the study page writes them. */
function organismWords(organisms: string[]): string {
  const words = [...new Set(organisms.map((o) => organismToCommon(o)).filter((o) => o && o !== "Unknown"))];
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w.toLowerCase())).join(", ");
}

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

export function studyTitle(f: StudyFacts): string {
  return `${f.title ? `${f.gse} — ${f.title}` : f.gse} · ${SITE_NAME}`;
}

/** The meta description: what the study is and what the file holds, at most 158 characters, cut once at most. */
export function studyDescription(f: StudyFacts): string {
  const MAX = 158;
  const facts = [
    organismWords(f.organisms),
    f.tissues.slice(0, 2).join(", "),
    f.samples != null ? `${whole(f.samples)} sample${f.samples === 1 ? "" : "s"}` : "",
    f.cells ? `${compact(f.cells)} cells` : "",
  ].filter(Boolean);
  const head = f.title ? `${f.gse}: ${f.title}` : `${f.gse}, reprocessed single-cell RNA-seq from GEO`;
  const load = "Load it in one line or through MCP.";
  for (const tail of [facts.length ? `${facts.join(" · ")}. ${load}` : load, facts.length ? `${facts.join(" · ")}.` : load]) {
    const room = MAX - tail.length - 1;
    if (room >= 60) return `${clip(head.endsWith(".") ? head : `${head}.`, room)} ${tail}`;
  }
  return clip(head, MAX);
}

/** schema.org/Dataset, with the fields Google Dataset Search reads (name, description, url, license, creator, distribution). */
export function studyJsonLd(f: StudyFacts): Record<string, unknown> {
  const url = `${SITE}/study/${f.gse}`;
  const description = f.abstract ?? studyDescription(f);
  const keywords = [...f.organisms.map((o) => organismToCommon(o)), ...f.tissues, ...f.diseases, ...f.assays, "single-cell RNA-seq"].filter(
    (k, i, a) => k && k !== "Unknown" && a.indexOf(k) === i
  );
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: f.title ? `${f.gse}: ${f.title}` : f.gse,
    // Google asks for 50 to 5,000 characters.
    description: clip(description.length >= 50 ? description : `${description} Reprocessed single-cell RNA-seq of GEO series ${f.gse}.`, 5000),
    identifier: f.gse,
    url,
    sameAs: GEO(f.gse),
    isBasedOn: GEO(f.gse),
    license: CC0,
    isAccessibleForFree: true,
    keywords,
    ...(f.assays.length ? { measurementTechnique: f.assays } : {}),
    ...(f.year ? { datePublished: String(f.year) } : {}),
    ...(f.updated_at ? { dateModified: f.updated_at.slice(0, 10) } : {}),
    ...(f.authors
      ? { creator: f.authors.split(/\s*,\s*/).filter((a) => a && !/^et al\.?$/i.test(a)).slice(0, 10).map((name) => ({ "@type": "Person", name })) }
      : {}),
    ...(f.pubmed_ids.length ? { citation: f.pubmed_ids.map(PUBMED) } : {}),
    includedInDataCatalog: { "@type": "DataCatalog", name: SITE_NAME, url: SITE },
    ...(f.download_url
      ? {
          distribution: [
            {
              "@type": "DataDownload",
              encodingFormat: f.s1 ? "application/json" : "application/x-singlet",
              contentUrl: f.download_url,
            },
          ],
        }
      : {}),
    ...(f.cells ? { variableMeasured: "gene expression per cell" } : {}),
  };
}

/** The plain-HTML summary put in #root: what the study is, what the file holds, how to load it, and the MCP connector. */
export function studySummaryHtml(f: StudyFacts): string {
  const e = escapeHtml;
  const row = (k: string, v: string | null) => (v ? `<dt class="text-muted-foreground">${e(k)}</dt><dd>${e(v)}</dd>` : "");
  const pubmed = f.pubmed_ids
    .slice(0, 3)
    .map((p) => `<a href="${PUBMED(p)}" rel="noopener">PubMed ${e(p)}</a>`)
    .join(", ");
  return [
    `<main id="study-summary" class="mx-auto max-w-3xl px-4 py-10">`,
    `<p class="text-sm text-muted-foreground"><a href="/">singlet.bio</a> › <a href="/search">Studies</a> › ${e(f.gse)}</p>`,
    `<h1 class="text-2xl mb-2">${e(f.gse)}${f.title ? `: ${e(f.title)}` : ""}</h1>`,
    f.authors ? `<p class="text-muted-foreground">${e(f.authors)}${f.year ? ` (${f.year})` : ""}</p>` : "",
    f.abstract ? `<p>${e(clip(f.abstract, 700))}</p>` : "",
    `<dl class="grid grid-cols-2 gap-x-4">`,
    row("Organism", organismWords(f.organisms) || null),
    row("Tissue", f.tissues.slice(0, 6).join(", ") || null),
    row("Disease", f.diseases.slice(0, 6).join(", ") || null),
    row("Assay", f.assays.slice(0, 4).join(", ") || null),
    row("Samples in the file", f.samples != null ? whole(f.samples) : null),
    row("Cells called", f.cells ? whole(f.cells) : null),
    `</dl>`,
    `<p>Source: <a href="${GEO(f.gse)}" rel="noopener">GEO ${e(f.gse)}</a>${pubmed ? `; ${pubmed}` : ""}. Reprocessed from the raw reads in SRA with one pipeline. Data: CC0.</p>`,
    `<h2 class="text-lg mt-6">Load it</h2>`,
    `<pre><code>pip install singlet\nimport singlet\nadata = singlet.load("${e(f.gse)}")</code></pre>`,
    `<p>R: <code>singlet::load("${e(f.gse)}")</code>. Metadata as JSON: <a href="/api/gse/${e(f.gse)}" rel="nofollow">/api/gse/${e(f.gse)}</a>${
      f.s1 ? `; Croissant: <a href="/api/croissant/${e(f.gse)}" rel="nofollow">/api/croissant/${e(f.gse)}</a>` : ""
    }.</p>`,
    `<h2 class="text-lg mt-6">From an AI assistant</h2>`,
    `<p>The same data is available through the singlet.bio MCP connector at <code>${MCP_URL}</code> (Streamable HTTP; sign in with Google or GitHub, free). ` +
      `Ask for ${e(f.gse)} by accession, for example with the <code>get_study</code> tool. Setup for Claude, ChatGPT, Codex, Cursor and VS Code: <a href="/docs/mcp">/docs/mcp</a>.</p>`,
    `</main>`,
  ]
    .filter(Boolean)
    .join("\n");
}

const setTag = (html: string, re: RegExp, tag: string) => (re.test(html) ? html.replace(re, tag) : html.replace("</head>", `  ${tag}\n</head>`));

/** The shell's head rewritten for a page: title, description, canonical, Open Graph and Twitter tags, robots, JSON-LD and extra links. */
export function withHead(
  shell: string,
  m: { title: string; description: string; url: string; noindex: boolean; jsonLd?: Record<string, unknown> | null; links?: string[] }
): string {
  const t = escapeHtml(m.title);
  const d = escapeHtml(m.description);
  const u = escapeHtml(m.url);
  let out = shell.replace(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`);
  out = setTag(out, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${d}" />`);
  out = setTag(out, /<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${u}" />`);
  out = setTag(out, /<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${u}" />`);
  out = setTag(out, /<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${t}" />`);
  out = setTag(out, /<meta property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${d}" />`);
  out = setTag(out, /<meta name="twitter:title"[^>]*\/>/, `<meta name="twitter:title" content="${t}" />`);
  out = setTag(out, /<meta name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${d}" />`);
  const extra = [
    ...(m.noindex ? ['<meta name="robots" content="noindex, follow" />'] : []),
    ...(m.links ?? []),
    // The app's usePageMeta reuses this element by id, so the browser does not add a second copy.
    ...(m.jsonLd ? [`<script type="application/ld+json" id="route-jsonld">${JSON.stringify(m.jsonLd).replace(/</g, "\\u003c")}</script>`] : []),
  ];
  return extra.length ? out.replace("</head>", `  ${extra.join("\n  ")}\n</head>`) : out;
}

/** The whole page for a study the site serves. */
export function renderStudyPage(shell: string, f: StudyFacts): string {
  const url = `${SITE}/study/${f.gse}`;
  const head = withHead(shell, {
    title: studyTitle(f),
    description: studyDescription(f),
    url,
    noindex: !f.indexable,
    jsonLd: studyJsonLd(f),
    links: [
      `<link rel="alternate" type="application/json" href="/api/gse/${escapeHtml(f.gse)}" />`,
      ...(f.s1 ? [`<link rel="describedby" type="application/ld+json" href="/api/croissant/${escapeHtml(f.gse)}" />`] : []),
    ],
  });
  return head.replace('<div id="root"></div>', `<div id="root">${studySummaryHtml(f)}</div>`);
}

/** The shell for an unknown or withheld study: the app still draws its "No such study" page; the head says so to programs. */
export function renderMissingPage(shell: string, gse: string): string {
  return withHead(shell, {
    title: `${gse} · ${SITE_NAME}`,
    description: `${gse} is not in the singlet.bio atlas.`,
    url: `${SITE}/study/${gse}`,
    noindex: true,
  });
}
