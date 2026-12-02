// Refreshes src/generated/landing-snapshot.json: the numbers the home page is prerendered with, so the HTML a
// visitor (or a program) receives already holds real content. The page refetches the live values after it loads.
//
//   node scripts/landing-snapshot.mjs            (runs first in `npm run build`)
//
// Reads only public GET endpoints. A failed fetch keeps the committed file, so a build never fails here.
import fs from "node:fs/promises";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const DATA = (process.env.SNAPSHOT_DATA_BASE ?? "https://data.singlet.bio").replace(/\/$/, "");
const FILE = new URL("../src/generated/landing-snapshot.json", import.meta.url);
const EXAMPLE = (await fs.readFile(new URL("../src/lib/install-snippets.ts", import.meta.url), "utf8")).match(/EXAMPLE_GSE = "(GSE\d+)"/)?.[1] ?? "GSE292829";

const get = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const text = await r.text();
  return { json: JSON.parse(text), bytes: Buffer.byteLength(text) };
};
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

// Example questions for the home page, in order of preference. The first one that the atlas answers well today
// leads the page (placeholder, the "Ask" card, the parse figure); the next two are offered as examples. Each names
// the words that should become filters, so the figure can underline them; the filter values come from the API.
const CANDIDATES = [
  { q: "microglia in the aging mouse brain", words: { microglia: "cell_type", aging: "q", mouse: "organism", brain: "tissue_group" } },
  { q: "T cells in human blood", words: { "T cells": "cell_type", human: "organism", blood: "tissue_group" } },
  { q: "fibroblasts in human skin", words: { fibroblasts: "cell_type", human: "organism", skin: "tissue_group" } },
  { q: "macrophages in the human lung", words: { macrophages: "cell_type", human: "organism", lung: "tissue_group" } },
  { q: "human PBMC in COVID-19", words: { human: "organism", PBMC: "tissue_group", "COVID-19": "disease_group" } },
];
const FIELD_LABEL = { cell_type: "cell type", organism: "organism", tissue_group: "tissue", disease_group: "disease", assay_family: "assay", q: "keyword" };
const MIN_STUDIES = 10; // fewer than this is not a result worth showing a newcomer
const MIN_ON_TOPIC = 0.6; // share of the first results in the organism and tissue that were asked for

/** A study as the cards show it: its facts and its processed samples (GEO also lists other libraries, such as antibody tags). */
function studyRecord(g) {
  const samples = (g.samples ?? [])
    .filter((s) => s.status === "DONE" && s.n_cells > 0 && !s.low_qc)
    .map((s) => ({ gsm_id: s.gsm_id, title: s.title, n_cells: s.n_cells, median_genes: s.median_genes, assay_family: s.assay_family, tissue_group: s.tissue_group, characteristics: s.characteristics ?? {} }));
  return {
    id: g.series.id,
    title: g.series.title,
    organism_label: g.series.organism_label,
    n_cells: g.series.n_cells,
    usable_samples: g.series.usable_samples,
    bytes: g.series.s1?.bytes ?? g.series.bundle_bytes ?? null,
    reference_build: g.series.reference_build,
    singlet_version: g.series.singlet_version,
    conditions: g.conditions ?? [],
    samples,
  };
}

async function tryExample(c) {
  const { json: r } = await get(`${BASE}/api/nl-search?q=${encodeURIComponent(c.q)}&limit=5`);
  const i = r.interpreted ?? {};
  const parts = [];
  for (const [word, field] of Object.entries(c.words)) {
    const value = (i[field] ?? [])[0];
    if (!value) return null; // the vocabulary no longer reads this word as that filter
    parts.push({ word, field: FIELD_LABEL[field], value });
  }
  const top = r.data ?? [];
  const wantTissue = (i.tissue_group ?? [])[0];
  const wantOrganism = (i.organism ?? [])[0];
  const onTopic = top.filter((s) => (!wantTissue || (s.tissue_groups ?? []).includes(wantTissue)) && (!wantOrganism || s.organism_primary === wantOrganism)).length / Math.max(1, top.length);
  return {
    q: c.q,
    parts,
    totals: { studies: r.totals?.studies ?? r.total ?? 0, samples: r.totals?.samples ?? 0, cells: r.totals?.cells ?? 0 },
    on_topic: +onTopic.toFixed(2),
    top: top.slice(0, 3).map((s) => ({ id: s.gse_id, title: s.title, organism_label: s.organism_label, tissue: (s.tissue_groups ?? []).find((t) => t !== "Other") ?? null, n_cells: s.n_cells, usable_samples: s.usable_samples ?? s.n_done ?? null, year: s.year ?? null })),
  };
}

try {
  const tried = (await Promise.all(CANDIDATES.map((c) => tryExample(c).catch(() => null)))).filter(Boolean);
  const good = tried.filter((e) => e.totals.studies >= MIN_STUDIES && e.on_topic >= MIN_ON_TOPIC);
  if (!good.length) throw new Error("no example question has enough on-topic results");
  for (const e of tried) console.log(`  example ${JSON.stringify(e.q)}: ${e.totals.studies} studies, ${Math.round(e.on_topic * 100)}% of the first results on topic${good.includes(e) ? "" : " (not shown)"}`);
  const [stats, facets, gse, manifest] = await Promise.all([
    get(`${BASE}/api/stats`),
    get(`${BASE}/api/facets?level=gse`),
    get(`${BASE}/api/gse/${EXAMPLE}`),
    get(`${DATA}/s1/m/${EXAMPLE}.json`),
  ]);
  if (!(stats.json.studies_with_files > 0)) throw new Error("stats: no studies_with_files");

  // The first study the lead question finds, in full: the hero shows it as the answer.
  const found = studyRecord((await get(`${BASE}/api/gse/${good[0].top[0].id}`)).json);
  if (!found.samples.length) throw new Error(`${found.id}: no processed samples`);
  const example = studyRecord(gse.json);
  const m = manifest.json;
  const ms = m.samples ?? [];
  const first = ms[0]?.members ?? {};
  const matrix = (name) => (first[name] ? { bytes: first[name].len, chunks: first[name].n_chunks ?? null } : null);
  const snapshot = {
    at: new Date().toISOString(),
    stats: stats.json,
    facets: facets.json,
    search: { lead: { ...good[0], study: found }, examples: good.slice(1, 3).map((e) => e.q) },
    example: {
      ...example,
      manifest: {
        bytes: manifest.bytes,
        n_samples: ms.length,
        sample_bytes_median: median(ms.map((s) => s.bytes)),
        sample_bytes_min: Math.min(...ms.map((s) => s.bytes)),
        sample_bytes_max: Math.max(...ms.map((s) => s.bytes)),
        first_sample: { gsm: ms[0]?.gsm, bytes: ms[0]?.bytes, n_called: ms[0]?.n_called, cells_table_bytes: first.cells?.len ?? null, exon: matrix("exon_counts.1pz"), intron: matrix("intron_counts.1pz"), junctions: matrix("sj_counts.1pz") },
        members: Object.keys(first).filter((k) => /\.1pz$/.test(k)).map((k) => k.replace(/\.1pz$/, "")),
      },
    },
  };
  await fs.writeFile(FILE, JSON.stringify(snapshot, null, 1) + "\n");
  console.log(`landing snapshot: ${snapshot.stats.studies_with_files} studies, ${snapshot.stats.cells_in_files} cells, example ${EXAMPLE} (${example.samples.length} samples), leads with ${JSON.stringify(good[0].q)}`);
} catch (e) {
  console.warn(`landing snapshot not refreshed (${String(e).slice(0, 160)}); keeping the committed file`);
}
