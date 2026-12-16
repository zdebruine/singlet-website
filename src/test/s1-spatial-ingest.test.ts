// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
// Forward path for Visium author files: s1/sp/<GSM>/<32hex>.<ext> is an accepted ingest key, and a manifest may name only spatial objects that are stored.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyObjectKey } from "../../functions/_shared/channel";
import { sha256Hex } from "../../functions/_shared/hash";
import { spatialExpectations } from "../../functions/_shared/s1-spatial";
import { onRequestPut } from "../../functions/api/ingest/s1-object";
import { onRequestPost as publishPost } from "../../functions/api/ingest/s1-publish";
import { createTestD1 } from "./helpers/d1-sqlite";

const TOKEN = "t";
const SAMPLE = JSON.parse(readFileSync("src/test/fixtures/s1/sample/GSM1000001.manifest.json", "utf8"));
const SCHEMA = readFileSync("schema/032_v2_catalog.sql", "utf8") + readFileSync("schema/033_v2_sample_rev_key.sql", "utf8") + readFileSync("schema/038_s1_catalog.sql", "utf8") + readFileSync("schema/001_init_local_nofts.sql", "utf8").replace(/PRAGMA[^;]*;/g, "") + `
CREATE TABLE sample_qc (gsm_id TEXT PRIMARY KEY, gse_id TEXT, usable INTEGER, qc_tier INTEGER, median_genes REAL, mapping_rate REAL, n_cells_called INTEGER);
`;
const BODY = new TextEncoder().encode("barcode,in_tissue,array_row,array_col,pxl_row_in_fullres,pxl_col_in_fullres\n");
let SHA = "";
let KEY = "";

function bucket() {
  const store = new Map<string, { size: number; customMetadata: Record<string, string> }>();
  return {
    store,
    async head(key: string) {
      if (store.has(key)) return store.get(key);
      return /^s1\/s\/GSM\d+\//.test(key) ? { size: SAMPLE.bytes, customMetadata: { sha256: SAMPLE.sha256 } } : null;
    },
    async get() {
      return null;
    },
    async put(key: string, body: unknown, opts: { customMetadata: Record<string, string>; sha256?: string }) {
      const size = body instanceof ReadableStream ? BODY.length : (body as Uint8Array).length;
      store.set(key, { size, customMetadata: opts.customMetadata });
      return { key, size, customMetadata: opts.customMetadata, uploaded: new Date() };
    },
  };
}
async function env() {
  return { DB: createTestD1(SCHEMA), SINGLET_DATA: bucket(), CHANNEL: "production", INGEST_TOKEN_SHA256: await sha256Hex(TOKEN) };
}
type Env = Awaited<ReturnType<typeof env>>;

const manifest = (spatial: unknown) => ({ format: "singlet-s1", manifest_version: 1, gse: "GSE9", rev: "1".repeat(16), created_at: "2026-12-16T08:00:00Z", reference_build: "GRCh38-2024-A",
  pipeline: { singlet_version: "1.4.10" }, samples: [{ ...SAMPLE, gsm: "GSM1000001", key: `s1/s/GSM1000001/${"a".repeat(32)}.s1`, spatial }] });
const entry = (over: Record<string, unknown> = {}) => ({ version: "sp1", positions: "authors", in_tissue_source: "authors", files: { tissue_positions: { key: KEY, sha256: SHA, bytes: BODY.length, ...over } } });
async function publish(e: Env, m: unknown) {
  const request = new Request("https://singlet.bio/api/ingest/s1-publish", { method: "POST", headers: { "x-ingest-token": TOKEN }, body: JSON.stringify({ final: true, manifest: m }) });
  const res = await publishPost({ request, env: e, params: {}, waitUntil: () => undefined } as never);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}
const put = (e: Env, key: string, sha: string) =>
  onRequestPut({ request: new Request(`https://singlet.bio/api/ingest/s1-object?key=${key}`, { method: "PUT", headers: { "x-ingest-token": TOKEN, "X-Content-SHA256": sha, "Content-Length": String(BODY.length) }, body: BODY, duplex: "half" } as RequestInit), env: e, params: {}, waitUntil: () => undefined } as never);

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  SHA = await sha256Hex(BODY);
  KEY = `s1/sp/GSM1000001/${SHA.slice(0, 32)}.csv`;
});
afterEach(() => vi.restoreAllMocks());

describe("spatial object keys", () => {
  it("classifies s1/sp keys with the digest in the name, and refuses other extensions", () => {
    const d = "ab".repeat(16);
    for (const ext of ["csv", "json", "png", "jpg", "tif"]) expect(classifyObjectKey(`s1/sp/GSM7/${d}.${ext}`)).toEqual({ ok: true, kind: "spatial", digest: d });
    expect(classifyObjectKey(`s1/sp/GSM7/${d}.exe`).ok).toBe(false);
    expect(classifyObjectKey(`s1/sp/GSE7.json`).ok).toBe(false);
    expect(classifyObjectKey(`s1/sp/GSM7/short.csv`).ok).toBe(false);
  });

  it("PUT s1-object stores one when the key digest is the start of the declared SHA-256, and refuses one that is not", async () => {
    const e = await env();
    const ok = await put(e, KEY, SHA);
    expect(ok.status).toBe(200);
    expect(e.SINGLET_DATA.store.get(KEY)?.customMetadata.sha256).toBe(SHA);
    const bad = await put(e, `s1/sp/GSM1000001/${"f".repeat(32)}.csv`, SHA);
    expect(bad.status).toBe(422);
  });
});

describe("s1-publish checks spatial objects", () => {
  it("collects every s1/sp key a manifest names with its declared size and sha256", () => {
    expect(spatialExpectations(manifest(entry()))).toEqual([{ key: KEY, bytes: BODY.length, sha256: SHA }]);
    expect(spatialExpectations({ samples: [{ gsm: "GSM1" }] })).toEqual([]);
  });

  it("refuses a manifest naming a spatial object that is missing, or stored with another size or sha256, and accepts the right one", async () => {
    const e = await env();
    const missing = await publish(e, manifest(entry()));
    expect(missing.status).toBe(409);
    expect(missing.body.problems).toEqual([{ key: KEY, problem: "missing" }]);
    e.SINGLET_DATA.store.set(KEY, { size: 3, customMetadata: { sha256: SHA } });
    expect((await publish(e, manifest(entry()))).body.problems[0].problem).toMatch(/size 3 != manifest/);
    e.SINGLET_DATA.store.set(KEY, { size: BODY.length, customMetadata: { sha256: "0".repeat(64) } });
    expect((await publish(e, manifest(entry()))).body.problems[0].problem).toMatch(/sha256 differs/);
    e.SINGLET_DATA.store.set(KEY, { size: BODY.length, customMetadata: { sha256: SHA } });
    const ok = await publish(e, manifest(entry()));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});
