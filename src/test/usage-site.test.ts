// @vitest-environment node
/** The website's side of the monthly cap (functions/_shared/usage.ts), against the data Worker's own routes in process. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCidx } from "../../workers/data/src/routes";
import { clearExhausted } from "../../workers/data/src/ledger";
import type { R2BucketLike } from "../../workers/data/src/handler";
import { runMeteredJson } from "../../functions/_shared/ai-metered";
import { sha256Hex } from "../../functions/_shared/hash";
import { forgetKeyMemo, resolveIdentity, type Identity } from "../../functions/_shared/identity";
import { LIMITS } from "../../functions/_shared/product-limits";
import { BROWSER_COOKIE, chargeOrRefuse, forgetMissingMeter, meter, SITE_COST_MICROS, trustedHeaders, visitorOf, withBrowserCookie } from "../../functions/_shared/usage";
import { onRequestGet as usageGet } from "../../functions/api/usage";
import { onRequestGet as exportGet } from "../../functions/api/cells/export";
import { onRequestPost as mcpPost } from "../../functions/mcp";
import { createTestD1 } from "./helpers/d1-sqlite";
import { LedgerNamespace } from "./helpers/ledger";

const SECRET = "shared-secret";
const KEY = "sk_live_" + "a".repeat(32);
const KEY2 = "sk_live_" + "c".repeat(32);
const SCHEMA = ["010_accounts.sql", "011_product.sql", "012_ai_budget.sql"].map((f) => readFileSync(`schema/${f}`, "utf8")).join("\n");

let ns: LedgerNamespace;
let asked: string[];
let pending: Promise<unknown>[];
/** "new" has the ledger, "old" is a data Worker deployed before it, "down" does not answer */
let worker: "new" | "old" | "down";
let monthly: string | null;
const waitUntil = (p: Promise<unknown>) => void pending.push(p);
const drain = async () => {
  while (pending.length) await pending.shift();
};

async function setup(extra: Record<string, unknown> = {}) {
  const db = createTestD1(SCHEMA);
  await db.exec(`INSERT INTO users (id, email) VALUES ('user-0001', 'a@example.org')`);
  for (const [id, k] of [["k1", KEY], ["k2", KEY2]]) await db.prepare(`INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash) VALUES (?1, 'user-0001', 't', 'sk_live_xxxx', ?2)`).bind(id, await sha256Hex(k)).run();
  return { DB: db, CIDX_INTERNAL_SECRET: SECRET, ...extra } as never as { DB: D1Database; CIDX_INTERNAL_SECRET: string };
}
const site = (path: string, headers: Record<string, string> = {}) => new Request(`https://singlet.bio${path}`, { headers: { "cf-connecting-ip": "203.0.113.4", "sec-fetch-site": "same-origin", ...headers } });
const run = async (handler: unknown, request: Request, env: unknown) => {
  const res = await (handler as (c: unknown) => Promise<Response>)({ request, env, waitUntil, params: {}, data: {}, next: async () => new Response() });
  await drain();
  return res;
};
const usage = async (env: unknown, headers: Record<string, string> = {}) => (await (await run(usageGet, site("/api/usage", headers), env)).json()) as Record<string, unknown>;
const who = async (env: never, request: Request): Promise<Identity> => {
  const r = await resolveIdentity(request, env, waitUntil);
  if (!r.ok) throw new Error("refused");
  return r.identity;
};

beforeEach(() => {
  ns = new LedgerNamespace();
  asked = [];
  pending = [];
  worker = "new";
  monthly = null;
  clearExhausted();
  forgetMissingMeter();
  forgetKeyMemo();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    asked.push(path);
    if (worker === "down") throw new TypeError("network");
    if (path.endsWith("/_meter") && worker === "old") return Response.json({ error: "not_found" }, { status: 404 });
    if (!path.includes("/cidx/")) return new Response("no", { status: 404 });
    return handleCidx(request, { bucket: { get: async () => null, head: async () => null } as never as R2BucketLike, cache: null, waitUntil, quota: ns, internalSecret: SECRET, limitsOverride: monthly });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the browser id", () => {
  const env = { CIDX_INTERNAL_SECRET: SECRET };
  const DEC = Date.parse("2026-12-16T10:00:00Z");

  it("is a signed first-party cookie that ends with the month", async () => {
    const v = await visitorOf(site("/api/cells"), env, true, DEC);
    expect(v.cookie).toMatch(/^__Host-singlet_browser=[\w-]{22}\.[\w-]{24}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
    expect(Number(/Max-Age=(\d+)/.exec(v.cookie!)![1])).toBe((Date.parse("2027-01-01T00:00:00Z") - DEC) / 1000);
    const value = v.cookie!.split(";")[0];
    const back = await visitorOf(site("/api/cells", { cookie: value }), env, true, DEC + 1000);
    expect(back).toMatchObject({ browser: v.browser, cookie: null });
    // forged, altered or last month's: a new one
    for (const [c, now] of [[`${BROWSER_COOKIE}=${"z".repeat(22)}.${"z".repeat(24)}`, DEC], [value, Date.parse("2027-01-02T00:00:00Z")]] as const) {
      const n = await visitorOf(site("/api/cells", { cookie: c }), env, true, now);
      expect(n.cookie).not.toBeNull();
      expect(n.browser).not.toBe(v.browser);
    }
  });

  it("goes to pages and opened links, never to scripts, and needs the secret", async () => {
    expect((await visitorOf(site("/api/cells"), env, false)).browser).toBeNull();
    expect((await visitorOf(site("/api/cells/export", { "sec-fetch-mode": "navigate" }), env, false)).browser).not.toBeNull();
    expect(await visitorOf(site("/api/cells"), {}, true)).toMatchObject({ browser: null, cookie: null });
  });

  it("is set only once something metered was used", async () => {
    const e = await setup();
    const id = await who(e as never, site("/api/cells"));
    expect(withBrowserCookie(id, new Response("x")).headers.get("set-cookie")).toBeNull();
    await meter(e, id, { op: "status" });
    expect(withBrowserCookie(id, new Response("x")).headers.get("set-cookie")).toBeNull();
    expect(trustedHeaders(e, id)).toMatchObject({ "x-cidx-internal": SECRET, "x-cidx-client-ip": "203.0.113.4" });
    expect(withBrowserCookie(id, new Response("x")).headers.get("set-cookie")).toContain(BROWSER_COOKIE);
  });
});

describe("GET /api/usage", () => {
  it("answers a percent with no amounts, signed out and signed in", async () => {
    const env = await setup();
    const out = await usage(env);
    expect(Object.keys(out).sort()).toEqual(["percent", "resets_at", "signed_in", "signed_out_share"]);
    expect(out).toMatchObject({ signed_in: false, percent: 0, signed_out_share: 0 });
    expect(String(out.resets_at)).toMatch(/-01T00:00:00\.000Z$/);
    const id = await who(env as never, site("/x", { authorization: `Bearer ${KEY}` }));
    expect(await chargeOrRefuse(env, id, 250_000)).toBeNull();
    expect(await usage(env, { authorization: `Bearer ${KEY}` })).toMatchObject({ signed_in: true, percent: 25, signed_out_share: null });
    // the account's other key sees the same meter
    expect(await usage(env, { authorization: `Bearer ${KEY2}` })).toMatchObject({ percent: 25 });
  });

  it("is null with an older data Worker, without the secret and when nothing answers, and the site goes on", async () => {
    const env = await setup();
    worker = "old";
    expect(await usage(env)).toMatchObject({ signed_in: false, percent: null, signed_out_share: null });
    const id = await who(env as never, site("/x"));
    const n = asked.length;
    expect(await chargeOrRefuse(env, id, 5)).toBeNull();
    expect(asked).toHaveLength(n); // not asked again for a while
    forgetMissingMeter();
    worker = "down";
    expect(await chargeOrRefuse(env, id, 5)).toBeNull();
    worker = "new";
    expect(await usage(await setup({ CIDX_INTERNAL_SECRET: undefined }))).toMatchObject({ percent: null });
  });
});

describe("sign-in rules", () => {
  it("are one shared constant", () => {
    expect(LIMITS).toEqual({ contrasts: { signedOut: 2, signedIn: 10 }, downloadCells: { signedOut: 100_000 }, studiesPerDay: { signedOut: 100, signedIn: 1000 } });
  });

  it("a signed-out download over 100,000 cells asks for sign-in before anything runs", async () => {
    const env = await setup();
    const res = await run(exportGet, site("/api/cells/export?cell_type=T%20cell&total_cells=100001"), env);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "sign_in_required", message: "Sign in (free) to download more than 100,000 cells at once." });
    expect(asked).toEqual([]);
    const asUser = await run(exportGet, site("/api/cells/export?cell_type=T%20cell&total_cells=100001", { authorization: `Bearer ${KEY}` }), env);
    expect(asUser.status).not.toBe(401);
  });
});

describe("MCP calls", () => {
  const call = (env: unknown, name = "get_atlas_stats") =>
    run(mcpPost, new Request("https://singlet.bio/mcp", { method: "POST", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }) }), env);
  type Reply = { result: { isError?: boolean; content: { text: string }[]; _meta: { error?: string; quota?: Record<string, unknown> } } };

  it("are charged to the account and stop with the plain message", async () => {
    const env = await setup();
    await call(env);
    expect(ns.used("acct:user-0001")).toBeGreaterThanOrEqual(SITE_COST_MICROS.tool);
    monthly = '{"monthly":{"account":0.00001}}';
    const r = (await (await call(env)).json()) as Reply;
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/^You have used this month's allowance\. It starts again on 1 /);
    expect(r.result._meta.error).toBe("allowance_used");
  });
});

describe("AI readings", () => {
  const price = { AI_PRICE_IN_USD_PER_M: "100", AI_PRICE_OUT_USD_PER_M: "100" };
  const read = (env: Record<string, unknown>, identity: Identity, response: unknown = { response: { a: 1 }, usage: { prompt_tokens: 1000, completion_tokens: 1000 } }) =>
    runMeteredJson({ ...env, AI: { run: async () => (response instanceof Error ? Promise.reject(response) : response) } } as never, identity, { system: "s", user: "u", schema: { type: "object" }, schemaName: "x", maxTokens: 100, daily: { kind: "search", what: "AI searches" } } as never, waitUntil);

  it("count toward the same meter at their token price", async () => {
    const env = { ...(await setup()), ...price };
    const id = await who(env as never, site("/x", { authorization: `Bearer ${KEY}` }));
    const r = await read(env, id);
    await drain();
    expect(r.ok).toBe(true);
    expect(r.quota).toBeUndefined();
    expect(ns.used("acct:user-0001")).toBeGreaterThan(200_000);
    expect(ns.used("acct:user-0001")).toBeLessThan(200_030);
  });

  it("a failed reading gives its hold back, and a used-up month refuses before the model is called", async () => {
    const env = { ...(await setup()), ...price };
    const id = await who(env as never, site("/x", { authorization: `Bearer ${KEY}` }));
    await expect(read(env, id, new Error("boom"))).rejects.toThrow("boom");
    await drain();
    expect(await meter(env, id, { op: "status" })).toMatchObject({ usage: { percent: expect.any(Number) } });
    expect(ns.used("acct:user-0001")).toBeLessThan(20);
    monthly = '{"monthly":{"account":0.000001}}';
    await chargeOrRefuse(env, id, 5);
    const r = await read(env, id);
    expect(r).toMatchObject({ ok: false, reason: "allowance", quota: { exceeded: true, used: 100, limit: 100 } });
  });

  it("fall back to the daily counts when the ledger cannot be asked", async () => {
    worker = "old";
    const env = { ...(await setup({ AI_LIMIT_SEARCH_USER: "1" })), ...price };
    const id = await who(env as never, site("/x", { authorization: `Bearer ${KEY}` }));
    expect(await read(env, id)).toMatchObject({ ok: true, quota: { used: 1, limit: 1 } });
    expect(await read(env, id)).toMatchObject({ ok: false, reason: "allowance" });
  });
});
