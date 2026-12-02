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

try {
  const [stats, facets, gse, manifest] = await Promise.all([
    get(`${BASE}/api/stats`),
    get(`${BASE}/api/facets?level=gse`),
    get(`${BASE}/api/gse/${EXAMPLE}`),
    get(`${DATA}/s1/m/${EXAMPLE}.json`),
  ]);
  if (!(stats.json.studies_with_files > 0)) throw new Error("stats: no studies_with_files");

  // The study card needs the processed samples only; GEO lists other libraries of the same study (antibody tags).
  const g = gse.json;
  const samples = (g.samples ?? [])
    .filter((s) => s.status === "DONE" && s.n_cells > 0 && !s.low_qc)
    .map((s) => ({ gsm_id: s.gsm_id, title: s.title, n_cells: s.n_cells, median_genes: s.median_genes, assay_family: s.assay_family, tissue_group: s.tissue_group, characteristics: s.characteristics ?? {} }));
  const m = manifest.json;
  const ms = m.samples ?? [];
  const first = ms[0]?.members ?? {};
  const matrix = (name) => (first[name] ? { bytes: first[name].len, chunks: first[name].n_chunks ?? null } : null);
  const snapshot = {
    at: new Date().toISOString(),
    stats: stats.json,
    facets: facets.json,
    example: {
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
  console.log(`landing snapshot: ${snapshot.stats.studies_with_files} studies, ${snapshot.stats.cells_in_files} cells, example ${EXAMPLE} (${samples.length} samples)`);
} catch (e) {
  console.warn(`landing snapshot not refreshed (${String(e).slice(0, 160)}); keeping the committed file`);
}
