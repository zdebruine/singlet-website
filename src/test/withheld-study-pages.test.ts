// @vitest-environment node
/** A withheld study serves no description; one withdrawn for reprocessing says why, any other reads as unknown. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { onRequestGet as gseGet } from "../../functions/api/gse/[id]";
import { loadDesignView } from "../../functions/api/gse/[id]/design";
import { REPROCESSING_NOTE } from "../../functions/_shared/withdrawals";
import { createTestD1 } from "./helpers/d1-sqlite";

const SCHEMA = `
CREATE TABLE alpha_withheld (gse_id TEXT PRIMARY KEY, reason TEXT, policy_version TEXT, added_at TEXT);
CREATE TABLE design_study (gse_id TEXT PRIMARY KEY, sidecar_key TEXT, rev TEXT);
INSERT INTO alpha_withheld VALUES ('GSE1', 'withdrawn for reprocessing: reads assigned to wrong cells', 'p', ''), ('GSE2', 'withdrawn: source study not public at GEO', 'p', '');
INSERT INTO design_study VALUES ('GSE1', 'k', 'r'), ('GSE2', 'k', 'r');
`;

async function call(db: D1Database, id: string) {
  vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
  const res = await gseGet({ env: { DB: db }, params: { id }, request: new Request(`https://singlet.bio/api/gse/${id}`), waitUntil: () => {} } as never);
  return { status: res.status, body: (await res.json()) as { error: string } };
}

describe("withheld study pages", () => {
  it("says why only for a study being reprocessed", async () => {
    const db = createTestD1(SCHEMA) as unknown as D1Database;
    expect(await call(db, "GSE1")).toEqual({ status: 404, body: { error: REPROCESSING_NOTE } });
    expect((await call(db, "GSE2")).body.error).toBe("Series GSE2 not found");
  });

  it("serves no curated design for either", async () => {
    const env = { DB: createTestD1(SCHEMA) as unknown as D1Database, SINGLET_DATA: { get: async () => ({ text: async () => "{}" }) } as unknown as R2Bucket };
    expect(await loadDesignView(env, "GSE1")).toBeNull();
    expect(await loadDesignView(env, "GSE2")).toBeNull();
  });
});
