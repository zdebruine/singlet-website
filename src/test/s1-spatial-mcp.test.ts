// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
// Visium spatial data in get_modalities and list_bundle_files (functions/_shared/s1-spatial): read from the manifest, else from the study index.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestPost } from "../../functions/mcp";
import { sha256Hex } from "../../functions/_shared/hash";
import { forgetKeyMemo } from "../../functions/_shared/identity";
import { clearPackIndexMemo } from "../../functions/_shared/mcp-s1";
import { parseLoadModalities, selectMembers } from "../../functions/_shared/s1-load-modalities";
import { resetS1ToolsGate } from "../../functions/_shared/s1-gate";
import { clearPackCache } from "../../functions/_shared/s1-packs";
import { configureS1 } from "../../functions/_shared/s1-urls";
import { onRequestPost as ingestPost } from "../../functions/api/ingest/s1-study";
import { createTestD1 } from "./helpers/d1-sqlite";
import { FakeHost } from "./helpers/zip";

const KEY = "sk_live_" + "b".repeat(32);
const TOKEN = "ingest-token";
const S2 = new Uint8Array(readFileSync("src/test/fixtures/s1/sample/GSM1000001.s1"));
const SAMPLE = JSON.parse(readFileSync("src/test/fixtures/s1/sample/GSM1000001.manifest.json", "utf8"));
const M = SAMPLE.members;
// The fixture object has exon and intron matrices. A junction matrix is listed over the intron matrix's bytes (a real pz2 member, so
// slice_cells can read it). mt_heteroplasmy (a stub recipe in the GSE145370 pilot) is a restricted member in Research Alpha: the v2
// ingest refuses it, so no sample object here has one.
const MEMBERS = {
  ...M,
  "sj_counts.1pz": { ...M["intron_counts.1pz"] },
};

const CATALOG = `
CREATE TABLE gse (id TEXT PRIMARY KEY, title TEXT, abstract TEXT, organism TEXT, n_gsm_total INTEGER, n_gsm_done INTEGER, n_gsm_failed INTEGER, n_cells INTEGER,
  pubmed_ids TEXT, r2_bundle_key TEXT, r2_bundle_bytes INTEGER, r2_bundle_n_gsms INTEGER, submitted_date TEXT, last_updated TEXT);
CREATE TABLE gse_meta (gse_id TEXT PRIMARY KEY, has_bundle INTEGER, organism_primary TEXT, n_usable_samples INTEGER, reference_mismatch INTEGER,
  n_usable_cells INTEGER, n_lowqc_samples INTEGER, n_lowqc_cells INTEGER, year INTEGER);
CREATE TABLE bundle_manifest (gse_id TEXT PRIMARY KEY, bytes INTEGER, n_gsms_in_bundle INTEGER, gsm_ids TEXT, reference_build TEXT, singlet_version TEXT, manifest_created_at TEXT);
CREATE TABLE gsm (gsm_id TEXT PRIMARY KEY, gse_id TEXT, organism_primary TEXT, tissue_group TEXT, disease_group TEXT, assay_family TEXT);
CREATE TABLE sample_qc (gsm_id TEXT PRIMARY KEY, gse_id TEXT, protocol TEXT, reference_build TEXT, n_input_reads INTEGER, uniquely_mapped_pct REAL,
  n_cells_called INTEGER, median_umi REAL, median_genes REAL, mapping_rate REAL, exonic_fraction REAL, intronic_fraction REAL, sequencing_saturation REAL,
  median_mito_fraction REAL, fraction_reads_in_cells REAL, total_genes_detected INTEGER, singlet_version TEXT, updated_at TEXT,
  matrix_bytes INTEGER, usable INTEGER, qc_tier INTEGER);
`;
const SCHEMA = ["010_accounts.sql", "012_ai_budget.sql", "032_v2_catalog.sql", "033_v2_sample_rev_key.sql", "038_s1_catalog.sql"].map((f) => readFileSync(`schema/${f}`, "utf8")).join("\n") + CATALOG;
const hex = (c: string, n: number) => c.repeat(n);
const sampleKey = (gsm: string) => `s1/s/${gsm}/${hex("a", 32)}.s1`;
const url = (gsm: string) => `https://data.singlet.bio/${sampleKey(gsm)}`;
const range = (name: string) => `bytes=${M[name].off}-${M[name].off + M[name].len - 1}`;

let indexBody: unknown = null;
let manifestText = "";
const bucketOf = (f: () => string) => ({ get: async (k: string) => (k === "s1/m/GSE1.json" ? { text: async () => f() } : k === "s1/sp/GSE1.json" && indexBody ? { text: async () => JSON.stringify(indexBody) } : null) });

async function seeded() {
  const db = createTestD1(SCHEMA);
  await db.exec(`INSERT INTO users (id, email, created_at) VALUES ('u1', 'u1@example.com', '2026-01-01T00:00:00Z')`).catch(async () => db.exec(`INSERT INTO users (id) VALUES ('u1')`));
  await db.prepare(`INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash) VALUES ('k1', 'u1', 't', 'sk_live_bbbb', ?1)`).bind(await sha256Hex(KEY)).run();
  const env = { DB: db, SINGLET_DATA: bucketOf(() => manifestText), INGEST_TOKEN_SHA256: await sha256Hex(TOKEN), MCP_RATE_PER_MIN: "1000" };
  const gse = "GSE1";
  const gsms = ["GSM1000001", "GSM1000002", "GSM1000003"];
  db.raw.prepare(`INSERT INTO gse (id, title, n_gsm_total, n_gsm_done, n_cells, r2_bundle_bytes, last_updated) VALUES (?, 'Study', 2, 2, 1000, 5000, '2026-10-01T00:00:00Z')`).run(gse);
  db.raw.prepare(`INSERT INTO gse_meta (gse_id, has_bundle) VALUES (?, 1)`).run(gse);
  // GSM1000002 is an older sample: no junction matrix
  const VIS = { ...M, "spatial_positions.tsv": { ...M["intron_counts.1pz"] } };
  const file = (kind: string, ext: string, bytes: number) => ({ key: `s1/sp/GSM1000001/${hex("c", 31)}${kind.length}.${ext}`, sha256: "c".repeat(64), bytes, source_url: `https://ftp.ncbi.nlm.nih.gov/geo/${kind}` });
  const spatial = { version: "sp1", library_id: "GSM1000001", positions: "authors", in_tissue_source: "authors", scalefactors: { spot_diameter_fullres: 89.4, tissue_lowres_scalef: 0.023 },
    files: { tissue_positions: file("pos", "csv", 1000), tissue_lowres_image: file("lowres", "png", 5000) } };
  const entry = (g: string) => ({ ...SAMPLE, gsm: g, key: sampleKey(g), members: g === "GSM1000003" ? M : VIS, ...(g === "GSM1000001" ? { spatial } : {}) });
  const manifest = { format: "singlet-s1", manifest_version: 1, gse, rev: hex("1", 16), created_at: "2026-10-23T08:00:00Z", reference_build: "GRCh38-2024-A", packs: { exon: hex("e", 32), intron: hex("f", 32) }, samples: gsms.map(entry), legacy: { key: `data/${gse}/${gse}.singlet`, etag: '"abc-3"', bytes: 5000 } };
  manifestText = JSON.stringify(manifest);
  const request = new Request("https://singlet.bio/api/ingest/s1-study", { method: "POST", headers: { "x-ingest-token": TOKEN }, body: JSON.stringify({ manifest, migration: { status: "verified", verify_ok: true } }) });
  const res = await ingestPost({ request, env, params: {}, waitUntil: () => undefined } as never);
  expect(res.status, await res.clone().text()).toBe(200);
  return env;
}
type Env = Awaited<ReturnType<typeof seeded>>;

async function rpc(env: Env | Record<string, unknown>, name: string, args: Record<string, unknown> = {}) {
  const request = new Request("https://singlet.bio/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const r = await onRequestPost({ request, env, waitUntil: () => undefined, params: {}, data: {}, next: async () => new Response(), functionPath: "/mcp" } as never);
  return ((await r.json()) as { result: { content: { text: string }[]; structuredContent?: any; isError?: boolean } }).result;
}

beforeEach(() => {
  forgetKeyMemo();
  configureS1(undefined);
  clearPackCache();
  clearPackIndexMemo();
  resetS1ToolsGate();
  indexBody = null;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const u = String(input instanceof Request ? input.url : input);
    return u.endsWith("/s1/sp/GSE1.json") && indexBody ? new Response(JSON.stringify(indexBody)) : new Response("", { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("get_modalities: spatial", () => {
  it("adds a spatial modality for Visium samples, authors positions from the manifest and grid for the rest", async () => {
    const env = await seeded();
    const r = (await rpc(env, "get_modalities", { gse_id: "GSE1" })).structuredContent;
    const sp = r.modalities.find((m: { name: string }) => m.name === "spatial");
    expect(sp).toMatchObject({ group: "Spatial", n_samples: 2 });
    expect(sp.per_sample).toEqual([
      { gsm_id: "GSM1000001", positions: "authors", in_tissue_source: "authors", files: ["tissue_positions", "tissue_lowres_image"], note: null },
      { gsm_id: "GSM1000002", positions: "grid", in_tissue_source: "singlet", files: [], note: null },
    ]);
    expect(sp.python).toBe('adata = singlet.load("GSE1")   # obsm["spatial"], uns["spatial"][GSM] (Squidpy layout)');
    expect(sp.r).toContain('singlet::load("GSE1")');
  });

  it("reads the study index for a sample the manifest does not link", async () => {
    const env = await seeded();
    indexBody = { version: "sp1", gse: "GSE1", samples: { GSM1000002: { positions: "grid", in_tissue_source: "singlet", files: {}, note: "GEO has no Space Ranger positions for this sample." } } };
    const r = (await rpc(env, "get_modalities", { gse_id: "GSE1" })).structuredContent;
    const sp = r.modalities.find((m: { name: string }) => m.name === "spatial");
    expect(sp.per_sample[1]).toMatchObject({ gsm_id: "GSM1000002", positions: "grid", note: "GEO has no Space Ranger positions for this sample." });
  });

  it("leaves a study without Visium samples alone", async () => {
    const env = await seeded();
    const r = (await rpc(env, "get_modalities", { gse_id: "GSE1", gsm_id: "GSM1000003" })).structuredContent;
    expect(r.modalities.some((m: { name: string }) => m.name === "spatial")).toBe(false);
  });
});

describe("list_bundle_files: spatial_files", () => {
  it("lists a sample's spatial files apart from its members", async () => {
    const env = await seeded();
    const r = (await rpc(env, "list_bundle_files", { gse_id: "GSE1", gsm_id: "GSM1000001" })).structuredContent;
    expect(r.spatial_files.map((f: { kind: string }) => f.kind)).toEqual(["tissue_positions", "tissue_lowres_image"]);
    expect(r.spatial_files[1]).toMatchObject({ bytes: 5000, url: expect.stringMatching(/^https:\/\/data\.singlet\.bio\/s1\/sp\/GSM1000001\//), source_url: "https://ftp.ncbi.nlm.nih.gov/geo/lowres" });
    expect(r.spatial.positions).toBe("authors");
    expect(r.files.every((f: { name: string }) => !f.name.startsWith("s1/sp/"))).toBe(true);
    const grid = (await rpc(env, "list_bundle_files", { gse_id: "GSE1", gsm_id: "GSM1000002" })).structuredContent;
    expect(grid.spatial_files).toEqual([]);
    expect(grid.spatial.positions).toBe("grid");
    const plain = (await rpc(env, "list_bundle_files", { gse_id: "GSE1", gsm_id: "GSM1000003" })).structuredContent;
    expect(plain.spatial_files).toBeUndefined();
  });
});
