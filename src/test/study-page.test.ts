// @vitest-environment node
/**
 * /study/<GSE> as a crawler reads it (functions/study/[id].ts, functions/_shared/study-page.ts): the study's own title, description,
 * canonical, Open Graph tags and schema.org/Dataset JSON-LD in the HTML, a plain summary in #root, 404 for withheld and unknown studies,
 * noindex for a served study that is not downloadable, and no D1 write on a page view.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest as studyPage } from "../../functions/study/[id]";
import { studyDescription, studyJsonLd, type StudyFacts } from "../../functions/_shared/study-page";
import { createTestD1 } from "./helpers/d1-sqlite";

const SHELL = readFileSync("index.html", "utf8").replace('<script type="module" src="/src/main.tsx"></script>', '<script type="module" src="/assets/index-abc.js"></script>');

const SCHEMA =
  readFileSync("schema/001_init_local_nofts.sql", "utf8").replace(/PRAGMA[^;]*;/g, "") +
  readFileSync("schema/046_gse_authors.sql", "utf8") +
  `CREATE TABLE gse_meta (gse_id TEXT PRIMARY KEY, has_bundle INTEGER, organism_primary TEXT, organisms TEXT, tissue_groups TEXT, disease_groups TEXT, assay_families TEXT,
     tissues_raw TEXT, cell_types_raw TEXT, n_conditions INTEGER, n_done INTEGER, n_total INTEGER, n_cells INTEGER, year INTEGER, n_usable_samples INTEGER, n_lowqc_samples INTEGER,
     reference_mismatch INTEGER, n_usable_cells INTEGER, n_lowqc_cells INTEGER, updated_at TEXT);`;

function seed(db: ReturnType<typeof createTestD1>, gse: string, o: { title?: string; hasBundle?: number; samples?: number; abstract?: string } = {}) {
  db.raw
    .prepare(`INSERT INTO gse (id, title, abstract, pubmed_ids, r2_bundle_key, submitted_date) VALUES (?, ?, ?, '["31234567"]', ?, '2019-10-02')`)
    .run(gse, o.title ?? "Single-cell atlas of the human lung", o.abstract ?? "We profiled 45,000 cells from healthy and fibrotic human lungs with droplet single-cell RNA-seq.", `data/${gse}/${gse}.singlet`);
  db.raw
    .prepare(
      `INSERT INTO gse_meta (gse_id, has_bundle, organism_primary, organisms, tissue_groups, disease_groups, assay_families, n_usable_samples, n_usable_cells, year, reference_mismatch, updated_at)
       VALUES (?, ?, 'Homo sapiens', '["Homo sapiens"]', '["Lung"]', '["Pulmonary fibrosis", "Other / unspecified"]', '["10x 3'' v3"]', ?, 45210, 2019, 0, '2026-12-01T03:00:00Z')`
    )
    .run(gse, o.hasBundle ?? 1, o.samples ?? 12);
  db.raw.prepare(`INSERT INTO gse_authors (gse_id, authors, n_authors, pmid, source) VALUES (?, 'Ada Lovelace, Alan Turing, et al.', 9, '31234567', 'pubmed')`).run(gse);
}

let writes: string[];
function env(db = createTestD1(SCHEMA)) {
  writes = [];
  const prepare = db.prepare.bind(db);
  const DB = new Proxy(db, {
    get(t, k) {
      if (k === "prepare")
        return (sql: string) => {
          if (/^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(sql)) writes.push(sql);
          return prepare(sql);
        };
      return (t as never)[k];
    },
  });
  const ASSETS = { fetch: async (r: Request) => (new URL(r.url).pathname === "/spa" ? new Response(SHELL, { headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"shell"' } }) : new Response("no", { status: 404 })) };
  return { DB, ASSETS, raw: db };
}

const get = (e: ReturnType<typeof env>, path: string) =>
  studyPage({ request: new Request(`https://singlet.bio${path}`), env: e, params: {}, waitUntil: () => undefined } as never);

beforeEach(() => vi.stubGlobal("caches", undefined));
afterEach(() => vi.unstubAllGlobals());

describe("/study/<GSE> HTML", () => {
  it("carries the study's title, description, canonical, Open Graph, JSON-LD and a summary", async () => {
    const e = env();
    seed(e.raw, "GSE138867");
    const res = await get(e, "/study/GSE138867");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
    expect(res.headers.get("ETag")).toBeNull();
    const html = await res.text();
    expect(html).toContain("<title>GSE138867 — Single-cell atlas of the human lung · singlet.bio</title>");
    expect(html).toContain('<link rel="canonical" href="https://singlet.bio/study/GSE138867" />');
    expect(html).toContain('<meta property="og:url" content="https://singlet.bio/study/GSE138867" />');
    expect(html).toContain('<meta property="og:title" content="GSE138867 — Single-cell atlas of the human lung · singlet.bio" />');
    expect(html).not.toContain('href="https://singlet.bio/" />');
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).not.toContain('name="robots"');
    const desc = html.match(/<meta name="description" content="([^"]*)"/)![1];
    expect(desc.length).toBeLessThanOrEqual(158);
    expect(desc).toBe("GSE138867: Single-cell atlas of the human lung. Human · Lung · 12 samples · 45K cells. Load it in one line or through MCP.");
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json" id="route-jsonld">([\s\S]*?)<\/script>/)![1]);
    expect(ld).toMatchObject({
      "@type": "Dataset",
      name: "GSE138867: Single-cell atlas of the human lung",
      url: "https://singlet.bio/study/GSE138867",
      identifier: "GSE138867",
      license: "https://creativecommons.org/publicdomain/zero/1.0/",
      isAccessibleForFree: true,
      datePublished: "2019",
      dateModified: "2026-12-01",
      creator: [{ "@type": "Person", name: "Ada Lovelace" }, { "@type": "Person", name: "Alan Turing" }],
      citation: ["https://pubmed.ncbi.nlm.nih.gov/31234567/"],
      distribution: [{ "@type": "DataDownload", contentUrl: "https://data.singlet.bio/data/GSE138867/GSE138867.singlet" }],
    });
    expect(ld.keywords).toEqual(expect.arrayContaining(["Human", "Lung", "Pulmonary fibrosis", "single-cell RNA-seq"]));
    expect(html).not.toContain("Other / unspecified");
    // The summary sits in #root, where the app draws over it, and points to GEO, the loaders and the MCP connector.
    const root = html.slice(html.indexOf('<div id="root">'));
    expect(root).toContain('<main id="study-summary"');
    expect(root).toContain("https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE138867");
    expect(root).toContain('singlet.load("GSE138867")');
    expect(root).toContain("https://singlet.bio/mcp");
    expect(root).toContain("<dd>45,210</dd>");
    expect(html).toContain('<script type="module" src="/assets/index-abc.js"></script>');
    expect(writes).toEqual([]);
  });

  it("escapes catalog text in the head, the summary and the JSON-LD", async () => {
    const e = env();
    seed(e.raw, "GSE2", { title: 'Lung "atlas" </script><script>alert(1)</script>', abstract: "a < b & c > d </script> plus enough words to make fifty characters." });
    const html = await (await get(e, "/study/GSE2")).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    const ld = html.match(/<script type="application\/ld\+json" id="route-jsonld">([\s\S]*?)<\/script>/)![1];
    expect(ld).not.toContain("</script>");
    expect(JSON.parse(ld).name).toBe('GSE2: Lung "atlas" </script><script>alert(1)</script>');
  });

  it("answers 404 with noindex for an unknown, a withheld and a malformed study; the app still draws its page", async () => {
    const e = env();
    seed(e.raw, "GSE3");
    e.raw.prepare(`INSERT INTO alpha_withheld (gse_id, reason, policy_version) VALUES ('GSE3', 'withdrawn for reprocessing: strand', 'p')`).run();
    for (const path of ["/study/GSE3", "/study/GSE999", "/study/not-a-study"]) {
      const res = await get(e, path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
      const html = await res.text();
      expect(html).toContain('<meta name="robots" content="noindex, follow" />');
      expect(html).toContain('<div id="root"></div>');
      expect(html).not.toContain("Single-cell atlas of the human lung");
      expect(html).not.toContain('<script type="application/ld+json"');
    }
    expect(writes).toEqual([]);
  });

  it("keeps a served study that is not downloadable out of the index", async () => {
    const e = env();
    seed(e.raw, "GSE4", { hasBundle: 0 });
    const res = await get(e, "/study/GSE4");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
    expect(html).toContain('<link rel="canonical" href="https://singlet.bio/study/GSE4" />');
  });

  it("redirects other spellings to the one address", async () => {
    const e = env();
    for (const path of ["/study/gse138867", "/study/GSE138867/"]) {
      const res = await get(e, path);
      expect(res.status).toBe(301);
      expect(res.headers.get("Location")).toBe("https://singlet.bio/study/GSE138867");
    }
  });

  it("serves the plain shell when D1 fails", async () => {
    const e = env();
    (e as { DB: unknown }).DB = { prepare: () => { throw new Error("D1 down"); } };
    const res = await get(e, "/study/GSE5");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Study-Page")).toBe("shell");
    expect(await res.text()).toBe(SHELL);
  });

  it("reads the facts from the edge cache when they are there", async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal("caches", {
      default: {
        match: async (r: Request) => store.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void store.set(r.url, res),
      },
    });
    const e = env();
    seed(e.raw, "GSE6");
    const pending: Promise<unknown>[] = [];
    const call = () => studyPage({ request: new Request("https://singlet.bio/study/GSE6"), env: e, params: {}, waitUntil: (p: Promise<unknown>) => pending.push(p) } as never);
    const first = await (await call()).text();
    await Promise.all(pending);
    expect([...store.keys()][0]).toMatch(/^https:\/\/singlet\.bio\/__study-page\/GSE6\?v=/);
    const reads = vi.spyOn(e.DB, "prepare");
    expect(await (await call()).text()).toBe(first);
    expect(reads).not.toHaveBeenCalled();
  });
});

describe("study page text", () => {
  const base: StudyFacts = {
    gse: "GSE1", title: null, abstract: null, organisms: [], tissues: [], diseases: [], assays: [], samples: null, cells: null, year: null,
    authors: null, pubmed_ids: [], download_url: null, s1: false, indexable: true, updated_at: null,
  };

  it("keeps the description under 160 characters for a long title", () => {
    const d = studyDescription({ ...base, title: "x ".repeat(200).trim(), organisms: ["Mus musculus"], samples: 3, cells: 1200 });
    expect(d.length).toBeLessThanOrEqual(158);
    expect(d.match(/…/g)).toHaveLength(1);
    expect(d).toMatch(/… Mouse · 3 samples · 1\.2K cells\. Load it in one line or through MCP\.$/);
  });

  it("gives a Dataset description of at least 50 characters with no abstract", () => {
    expect(String(studyJsonLd(base).description).length).toBeGreaterThanOrEqual(50);
    expect(studyJsonLd(base)).not.toHaveProperty("distribution");
  });
});
