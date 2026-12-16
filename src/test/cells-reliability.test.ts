import { beforeEach, describe, expect, it, vi } from "vitest";
import { cellIndex, clearCellIndexMemo, IndexUnavailableError } from "../../functions/_shared/cells/atlas-index";
import { clearFactsMemo } from "../../functions/_shared/cells/sample-facts";
import { onRequestGet } from "../../functions/api/cells/index";

const noWait = { sleep: async () => {}, random: () => 0.5 };
const res = (status: number, body = "") => new Response(body, { status });

beforeEach(() => {
  clearCellIndexMemo();
  clearFactsMemo();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("cell index fetch failures", () => {
  it("retries a 5xx at most twice, then throws IndexUnavailableError (no raw exception)", async () => {
    const f = vi.fn(async () => res(500, "boom"));
    await expect(cellIndex({ fetcher: f, ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("does not retry a 404", async () => {
    const f = vi.fn(async () => res(404));
    await expect(cellIndex({ fetcher: f, ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("turns a network error into IndexUnavailableError", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("network lost");
    });
    await expect(cellIndex({ fetcher: f, ...noWait })).rejects.toMatchObject({ name: "IndexUnavailableError" });
  });

  it("turns a malformed current.json into IndexUnavailableError", async () => {
    await expect(cellIndex({ fetcher: async () => res(200, "<html>not json"), ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
    clearCellIndexMemo();
    await expect(cellIndex({ fetcher: async () => res(200, '{"version":"nope"}'), ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
  });

  it("turns a malformed index directory into IndexUnavailableError", async () => {
    const f = async (url: string) => (url.endsWith("current.json") ? res(200, '{"version":"20261216T1320Z-6ff95e11"}') : res(200, "{truncated"));
    await expect(cellIndex({ fetcher: f, ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
  });

  it("recovers on a retry after one transient failure", async () => {
    let n = 0;
    const f = async () => (n++ === 0 ? res(503) : res(200, '{"version":"nope"}'));
    await expect(cellIndex({ fetcher: f, ...noWait })).rejects.toThrow(/no current version/);
    expect(n).toBe(2);
  });

  it("answers at once during the failure cooldown instead of retrying again", async () => {
    const f = vi.fn(async () => res(500));
    const now = Date.now();
    await expect(cellIndex({ fetcher: f, now, ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
    await expect(cellIndex({ fetcher: f, now: now + 1000, ...noWait })).rejects.toBeInstanceOf(IndexUnavailableError);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("GET /api/cells never throws", () => {
  const ctx = (db: unknown) =>
    ({ request: new Request("https://singlet.bio/api/cells?cell_type=T%20cell&limit=1"), env: { DB: db }, waitUntil: () => {} }) as unknown as Parameters<typeof onRequestGet>[0];

  it("answers 503 with Retry-After when D1 and the index are both down", async () => {
    vi.stubGlobal("fetch", async () => res(500));
    const db = { prepare: () => ({ bind: () => ({ first: async () => { throw new Error("D1 down"); }, all: async () => { throw new Error("D1 down"); } }), first: async () => { throw new Error("D1 down"); }, all: async () => { throw new Error("D1 down"); } }) };
    const r = await onRequestGet(ctx(db));
    expect(r.status).toBe(503);
    expect(r.headers.get("Retry-After")).toBeTruthy();
    expect(((await r.json()) as { error: string }).error).toBe("unavailable");
    vi.unstubAllGlobals();
  });

  it("answers 503 even when the DB binding itself throws", async () => {
    vi.stubGlobal("fetch", async () => res(500));
    const r = await onRequestGet(ctx({ prepare: () => { throw new Error("binding gone"); } }));
    expect(r.status).toBe(503);
    expect(r.headers.get("Retry-After")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
