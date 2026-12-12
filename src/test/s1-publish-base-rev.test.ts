// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestPost as publishPost } from "../../functions/api/ingest/s1-publish";
import { sha256Hex } from "../../functions/_shared/hash";
import { createTestD1 } from "./helpers/d1-sqlite";

const TOKEN = "t";
const SAMPLE = JSON.parse(readFileSync("src/test/fixtures/s1/sample/GSM1000001.manifest.json", "utf8"));
const SCHEMA = readFileSync("schema/032_v2_catalog.sql", "utf8") + readFileSync("schema/033_v2_sample_rev_key.sql", "utf8") + readFileSync("schema/038_s1_catalog.sql", "utf8") + readFileSync("schema/001_init_local_nofts.sql", "utf8").replace(/PRAGMA[^;]*;/g, "") + `
CREATE TABLE sample_qc (gsm_id TEXT PRIMARY KEY, gse_id TEXT, usable INTEGER, qc_tier INTEGER, median_genes REAL, mapping_rate REAL, n_cells_called INTEGER);
`;

/** An R2 stand-in: every object the manifests name is present with the size and SHA-256 they declare. */
function bucket() {
  const store = new Map<string, { size: number; etag: string; customMetadata: Record<string, string>; body?: Uint8Array }>();
  let n = 0;
  const b = {
    store,
    beforePut: undefined as undefined | (() => void),
    async head(key: string) {
      if (store.has(key)) return store.get(key);
      const m = key.match(/^s1\/s\/(GSM\d+)\//);
      return m ? { size: SAMPLE.bytes, customMetadata: { sha256: SAMPLE.sha256 } } : null;
    },
    async get(key: string) {
      const o = store.get(key);
      return o?.body ? { ...o, json: async () => JSON.parse(new TextDecoder().decode(o.body!)) } : null;
    },
    async put(key: string, bytes: Uint8Array, opts: { customMetadata: Record<string, string>; onlyIf?: { etagMatches?: string } | Headers }) {
      const hook = b.beforePut;
      b.beforePut = undefined;
      hook?.();
      const c = opts.onlyIf;
      if (c instanceof Headers) {
        if (c.get("If-None-Match") === "*" && store.has(key)) return null;
      } else if (c?.etagMatches && store.get(key)?.etag !== c.etagMatches) return null;
      store.set(key, { size: bytes.length, etag: `e${++n}`, customMetadata: opts.customMetadata, body: bytes });
      return {};
    },
  };
  return b;
}

async function setup() {
  return { DB: createTestD1(SCHEMA), SINGLET_DATA: bucket(), CHANNEL: "production", INGEST_TOKEN_SHA256: await sha256Hex(TOKEN) };
}

function manifest(gsms: string[], rev: string) {
  return { format: "singlet-s1", manifest_version: 1, gse: "GSE7", rev, created_at: "2026-12-08T08:00:00Z", reference_build: "GRCh38-2024-A",
    pipeline: { singlet_version: "1.4.10" }, samples: gsms.map((g) => ({ ...SAMPLE, gsm: g, key: `s1/s/${g}/${"a".repeat(32)}.s1` })) };
}

async function publish(env: Awaited<ReturnType<typeof setup>>, body: Record<string, unknown>) {
  const request = new Request("https://singlet.bio/api/ingest/s1-publish", { method: "POST", headers: { "x-ingest-token": TOKEN }, body: JSON.stringify({ final: true, ...body }) });
  const res = await publishPost({ request, env, params: {}, waitUntil: () => undefined } as never);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const studyRev = (env: Awaited<ReturnType<typeof setup>>) =>
  (env.DB.raw.prepare(`SELECT rev FROM s1_study WHERE gse_id = 'GSE7'`).get() as { rev: string } | undefined)?.rev ?? "";

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe("s1-publish base_rev compare-and-swap", () => {
  it("publishes onto the rev the shipper merged on, and refuses a stale base with the current rev", async () => {
    const env = await setup();
    const first = await publish(env, { manifest: manifest(["GSM1000001"], "1".repeat(16)), base_rev: "" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(studyRev(env)).toBe("1".repeat(16));

    // a second shipper that merged onto the empty study loses: nothing is written
    const stale = await publish(env, { manifest: manifest(["GSM1000002"], "2".repeat(16)), base_rev: "" });
    expect(stale.status).toBe(409);
    expect(stale.body.current_rev).toBe("1".repeat(16));
    expect(studyRev(env)).toBe("1".repeat(16));

    // merged onto the current rev, it lands
    const fresh = await publish(env, { manifest: manifest(["GSM1000001", "GSM1000002"], "3".repeat(16)), base_rev: "1".repeat(16) });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(200);
    expect(studyRev(env)).toBe("3".repeat(16));
  });

  it("makes the check and the manifest write one step: a publish that lands between them wins and the other gets 409", async () => {
    const env = await setup();
    expect((await publish(env, { manifest: manifest(["GSM1000001"], "1".repeat(16)), base_rev: "" })).status).toBe(200);
    const key = "s1/m/GSE7.json";
    env.SINGLET_DATA.beforePut = () => env.SINGLET_DATA.store.set(key, { size: 1, etag: "other", customMetadata: { rev: "5".repeat(16) } });
    const lost = await publish(env, { manifest: manifest(["GSM1000001", "GSM1000002"], "3".repeat(16)), base_rev: "1".repeat(16) });
    expect(lost.status).toBe(409);
    expect(lost.body.current_rev).toBe("5".repeat(16));
    expect(studyRev(env)).toBe("1".repeat(16));
  });

  it("makes a first publish create-only: of two first writers of a new study, the second gets 409 and its retry merges", async () => {
    const env = await setup();
    const key = "s1/m/GSE7.json";
    env.SINGLET_DATA.beforePut = () => env.SINGLET_DATA.store.set(key, { size: 1, etag: "first", customMetadata: { rev: "6".repeat(16) } });
    const lost = await publish(env, { manifest: manifest(["GSM1000002"], "2".repeat(16)), base_rev: "" });
    expect(lost.status).toBe(409);
    expect(lost.body.current_rev).toBe("6".repeat(16));
    expect(studyRev(env)).toBe("");
    const retry = await publish(env, { manifest: manifest(["GSM1000001", "GSM1000002"], "7".repeat(16)), base_rev: "6".repeat(16) });
    expect(retry.status, JSON.stringify(retry.body)).toBe(200);
    expect(studyRev(env)).toBe("7".repeat(16));
  });

  it("passes a retried publish that already landed, and leaves posts without base_rev as before", async () => {
    const env = await setup();
    expect((await publish(env, { manifest: manifest(["GSM1000001"], "1".repeat(16)), base_rev: "" })).status).toBe(200);
    expect((await publish(env, { manifest: manifest(["GSM1000001"], "1".repeat(16)), base_rev: "" })).status).toBe(200);
    expect((await publish(env, { manifest: manifest(["GSM1000001", "GSM1000002"], "4".repeat(16)) })).status).toBe(200);
    expect(studyRev(env)).toBe("4".repeat(16));
  });
});

describe("s1-publish shrink guard", () => {
  it("refuses a publish that drops a sample unless removed names it", async () => {
    const env = await setup();
    await publish(env, { manifest: manifest(["GSM1000001", "GSM1000002"], "1".repeat(16)), base_rev: "" });

    const shrunk = await publish(env, { manifest: manifest(["GSM1000002"], "2".repeat(16)), base_rev: "1".repeat(16) });
    expect(shrunk.status).toBe(409);
    expect(shrunk.body.dropped).toEqual(["GSM1000001"]);
    expect(studyRev(env)).toBe("1".repeat(16));

    const retracted = await publish(env, { manifest: manifest(["GSM1000002"], "2".repeat(16)), base_rev: "1".repeat(16), removed: ["GSM1000001"] });
    expect(retracted.status, JSON.stringify(retracted.body)).toBe(200);
    expect(studyRev(env)).toBe("2".repeat(16));
  });
});
