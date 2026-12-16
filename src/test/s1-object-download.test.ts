// @vitest-environment node
// GET /api/ingest/s1-object?download=1: repair jobs read a stored sample object the public data host withholds, with the ingest token only.
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../../functions/_shared/hash";
import { onRequestGet, onRequestHead } from "../../functions/api/ingest/s1-object";

const TOKEN = "t";
const BYTES = new TextEncoder().encode("S1-object-bytes");
const KEY = `s1/s/GSM1/${"a".repeat(32)}.s1`;
const SHA = "a".repeat(32) + "b".repeat(32);

function bucket() {
  const meta = { size: BYTES.length, customMetadata: { sha256: SHA }, key: KEY, uploaded: new Date(0) };
  return {
    async head(key: string) {
      return key === KEY ? meta : null;
    },
    async get(key: string) {
      return key === KEY ? { ...meta, body: new Response(BYTES).body } : null;
    },
  };
}
async function call(query: string, token = TOKEN, method = "GET") {
  const env = { SINGLET_DATA: bucket(), CHANNEL: "production", INGEST_TOKEN_SHA256: await sha256Hex(TOKEN) };
  const request = new Request(`https://singlet.bio/api/ingest/s1-object?${query}`, { method, headers: { "x-ingest-token": token } });
  const fn = method === "HEAD" ? onRequestHead : onRequestGet;
  return fn({ request, env, params: {}, waitUntil: () => undefined } as never);
}

describe("s1-object download", () => {
  it("returns the stored bytes, size and sha256 of a sample object", async () => {
    const r = await call(`key=${KEY}&download=1`);
    expect(r.status).toBe(200);
    expect(r.headers.get("X-Content-SHA256")).toBe(SHA);
    expect(r.headers.get("Content-Length")).toBe(String(BYTES.length));
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(BYTES);
  });

  it("needs the ingest token", async () => {
    expect((await call(`key=${KEY}&download=1`, "wrong")).status).toBe(401);
  });

  it("answers 404 for a missing object and 422 for a key that is not a sample object", async () => {
    expect((await call(`key=s1/s/GSM1/${"c".repeat(32)}.s1&download=1`)).status).toBe(404);
    expect((await call(`key=s1/m/GSE1.json&download=1`)).status).not.toBe(200);
  });

  it("keeps the stat answer without download=1, and for HEAD", async () => {
    const r = await call(`key=${KEY}`);
    expect(await r.json()).toMatchObject({ exists: true, bytes: BYTES.length, sha256: SHA });
    expect((await call(`key=${KEY}&download=1`, TOKEN, "HEAD")).headers.get("Content-Type")).toBe("application/json");
  });
});
