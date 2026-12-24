// @vitest-environment node
/** The monthly cap per person in the data Worker: workers/data/src/{ledger,limits,routes}.ts; docs/USAGE-CAP.md. */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { AllowanceUsed, ceilingReached, clearDaily, clearExhausted, HOLD_TTL_MS, Meter, noteSpend, SPEND_FLUSH_MICROS } from "../../workers/data/src/ledger";
import { identify, monthlyLimits, rateLimit, type Subject } from "../../workers/data/src/limits";
import { handleCidx, isPipeline, meteredGet, PIPELINE_HEADER, type CidxDeps } from "../../workers/data/src/routes";
import type { R2BucketLike, R2ObjectBodyLike } from "../../workers/data/src/handler";
import { allowanceUsedMessage, MONTHLY_USD, normalizeIp, USAGE_HEADER, usageMonth, usagePercent, usageResetsAt } from "../../functions/_shared/usage-cap";
import { LedgerNamespace } from "./helpers/ledger";

const DEC = Date.parse("2026-12-16T10:00:00Z");
const SECRET = "test-secret";
const one = (id: string, limit: number): Subject => ({ id, tier: "key", signedIn: true, payers: [{ id, limit }] });

let ns: LedgerNamespace;
let pending: Promise<unknown>[];
const waitUntil = (p: Promise<unknown>) => void pending.push(p);
const drain = async () => {
  while (pending.length) await pending.shift();
};

beforeEach(() => {
  ns = new LedgerNamespace();
  pending = [];
  clearExhausted();
  clearDaily();
});

describe("what people see", () => {
  it("is a percent, with words and a date", () => {
    expect(usagePercent(0, 1e6)).toBe(0);
    expect(usagePercent(1, 1e6)).toBe(0.1);
    expect(usagePercent(123_456, 1e6)).toBe(12.3);
    expect(usagePercent(999_999, 1e6)).toBe(99.9);
    expect(usagePercent(1e6, 1e6)).toBe(100);
    expect(allowanceUsedMessage(false)).toBe("You have used the free amount for this month. Sign in (free) to keep going.");
    expect(allowanceUsedMessage(true, DEC)).toBe("You have used this month's allowance. It starts again on 1 January.");
    expect(usageMonth(DEC)).toBe("2026-12");
    expect(new Date(usageResetsAt(DEC)).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("the limits are one dollar an account and a tenth of it signed out", () => {
    expect(MONTHLY_USD).toEqual({ account: 1, browser: 0.1, direct: 0.1, network: 1 });
    expect(monthlyLimits('{"monthly":{"browser":0.5,"other":1}}')).toEqual({ ...MONTHLY_USD, browser: 0.5 });
    expect(monthlyLimits("{")).toEqual(MONTHLY_USD);
  });
});

describe("the ledger object", () => {
  const ask = async (op: string, body: Record<string, unknown>) => {
    const r = await ns.object("acct:a").fetch(new Request(`https://q/${op}`, { method: "POST", body: JSON.stringify({ now: DEC, ...body }) }));
    return { status: r.status, ...((await r.json()) as { used: number; held: number }) };
  };

  it("adds up within a UTC month and starts again in the next one", async () => {
    await ask("add", { micros: 900 });
    expect(await ask("charge", { micros: 200, limit: 1000 })).toMatchObject({ status: 200, used: 1100 });
    expect((await ask("charge", { micros: 1, limit: 1000 })).status).toBe(429);
    expect((await ask("charge", { micros: 1, limit: 1000, now: Date.parse("2026-12-31T23:59:59Z") })).status).toBe(429);
    expect(await ask("charge", { micros: 1, limit: 1000, now: Date.parse("2027-01-01T00:00:00Z") })).toMatchObject({ status: 200, used: 1 });
  });

  it("holds an estimate and settles to the cost", async () => {
    expect(await ask("reserve", { id: "r", micros: 500, limit: 1000 })).toMatchObject({ used: 0, held: 500 });
    expect(await ask("settle", { id: "r", reserved: 500, micros: 120 })).toMatchObject({ used: 120, held: 0 });
  });

  it("parallel requests pass the limit by at most one request's hold", async () => {
    const r = await Promise.all(Array.from({ length: 50 }, (_, i) => ask("reserve", { id: `r${i}`, micros: 10_000, limit: 95_000 })));
    expect(r.filter((x) => x.status === 200)).toHaveLength(10);
    expect((await ask("status", {})).held).toBe(100_000);
  });

  it("a request that was let in may finish, whatever its own hold grew to", async () => {
    await ask("add", { micros: 900 });
    expect((await ask("reserve", { id: "a", micros: 50, limit: 1000 })).status).toBe(200);
    expect((await ask("reserve", { id: "b", micros: 50, limit: 1000 })).status).toBe(200);
    expect((await ask("reserve", { id: "c", micros: 50, limit: 1000 })).status).toBe(429);
    expect((await ask("reserve", { id: "a", micros: 5_000, limit: 1000 })).status).toBe(200);
    expect((await ask("reserve", { id: "b", micros: 5_000, limit: 1000 })).status).toBe(429);
  });

  it("keeps used amounts and large holds over an eviction, and counts a hold nobody settled", async () => {
    await ask("add", { micros: 300 });
    await ask("reserve", { id: "dead", micros: 5_000, limit: 1e6 });
    ns.evict();
    expect(await ask("status", {})).toMatchObject({ used: 300, held: 5_000 });
    expect(await ask("status", { now: DEC + HOLD_TTL_MS })).toMatchObject({ used: 5_300, held: 0 });
    // the request was alive after all: its real cost replaces the hold
    expect(await ask("settle", { id: "dead", reserved: 5_000, micros: 700, now: DEC + HOLD_TTL_MS + 1 })).toMatchObject({ used: 1_000, held: 0 });
  });

  it("sets one alarm for after the month and erases itself then", async () => {
    await ask("add", { micros: 300 });
    const at = ns.alarms.get("acct:a")!;
    expect(at).toBeGreaterThanOrEqual(usageResetsAt(DEC));
    expect(at).toBeLessThan(usageResetsAt(DEC) + 3_600_000);
    ns.alarms.clear();
    await ask("add", { micros: 1 });
    ns.evict();
    await ask("add", { micros: 1 });
    expect(ns.alarms.size).toBe(0);
    const kv = ns.stores.get("acct:a")!;
    kv.set("m", { month: "2020-01", used: 5, holds: {}, alarm: true });
    await ns.object("acct:a").alarm();
    expect(kv.size).toBe(0);
  });

  it("ignores the old daily counters", async () => {
    ns.object("acct:a");
    ns.stores.get("acct:a")!.set("u", { day: "2026-12-16", cells: 1e9, usd: 5 });
    expect(await ask("status", {})).toMatchObject({ used: 0, held: 0 });
  });
});

describe("one request's meter", () => {
  it("reserves, settles after the answer and includes the ledger's own cost", async () => {
    const m = new Meter(ns, one("acct:m1", 1e6), waitUntil);
    await m.reserve(50);
    expect(m.state().percent).toBe(0.1);
    m.settle(400);
    await drain();
    expect(ns.used("acct:m1")).toBeGreaterThan(400);
    expect(ns.used("acct:m1")).toBeLessThan(410);
  });

  it("a request that did nothing costs nothing", async () => {
    const m = new Meter(ns, one("acct:m2", 1e6), waitUntil);
    await m.reserve(50);
    m.settle(0);
    await drain();
    expect(ns.used("acct:m2")).toBe(0);
  });

  it("refuses with the plain message and remembers it without asking again", async () => {
    await new Meter(ns, one("acct:m3", 100), waitUntil).charge(200);
    await expect(new Meter(ns, one("acct:m3", 100), waitUntil).charge(1)).rejects.toThrow(/used this month's allowance\. It starts again on 1 /);
    const n = ns.calls.length;
    const e = await new Meter(ns, one("acct:m3", 100), waitUntil).reserve(1).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AllowanceUsed);
    expect((e as AllowanceUsed).body).toMatchObject({ error: "allowance_used", signed_in: true, percent: 100 });
    expect(ns.calls).toHaveLength(n);
  });

  it("while running requests hold the rest it says to wait, and is not remembered as used up", async () => {
    const s = one("acct:m5", 1000);
    const first = new Meter(ns, s, waitUntil);
    await first.reserve(5_000);
    const e = (await new Meter(ns, s, waitUntil).reserve(50).catch((x: unknown) => x)) as AllowanceUsed;
    expect(e.body).toMatchObject({ error: "rate_limited", percent: 0 });
    expect(e.body.message).toMatch(/still running/);
    first.settle(100);
    await drain();
    await new Meter(ns, s, waitUntil).reserve(50);
  });

  it("fails open when the ledger is down or not bound", async () => {
    ns.down = true;
    const m = new Meter(ns, one("acct:m4", 100), waitUntil);
    await m.reserve(1e9);
    expect(m.state().percent).toBeNull();
    m.settle(5);
    await drain();
    await new Meter(null, one("acct:m4", 100), waitUntil).reserve(1e9);
  });

  it("gives back what one payer held when the other refuses", async () => {
    const s: Subject = { id: "web:b1", tier: "anon", signedIn: false, payers: [{ id: "web:b1", limit: 1e5 }, { id: "net:n1", limit: 10 }] };
    await new Meter(ns, { ...s, payers: [s.payers[1]] }, waitUntil).add(20);
    clearExhausted();
    await expect(new Meter(ns, s, waitUntil).reserve(5_000)).rejects.toThrow(/Sign in \(free\)/);
    await drain();
    expect(ns.used("web:b1")).toBe(0);
    const r = (await (await ns.object("web:b1").fetch(new Request("https://q/status", { method: "POST", body: "{}" }))).json()) as { held: number };
    expect(r.held).toBe(0);
  });
});

describe("who pays", () => {
  const who = (headers: Record<string, string>, trusted = false, db: Parameters<typeof identify>[1] = null) => identify(new Request("https://x/", { headers }), db, { trusted, salt: "s" });
  const ids = (s: Subject) => s.payers.map((p) => `${p.id.split(":")[0]}=${p.limit / 1e6}`);
  const browser = "b".repeat(22);

  it("a browser pays for itself and for its network", async () => {
    const a = await who({ "x-cidx-client-ip": "203.0.113.9", "x-cidx-browser": browser }, true);
    expect(ids(a)).toEqual(["web=0.1", "net=1"]);
    expect(a.signedIn).toBe(false);
    const b = await who({ "x-cidx-client-ip": "203.0.113.9", "x-cidx-browser": "c".repeat(22) }, true);
    expect(b.payers[0].id).not.toBe(a.payers[0].id);
    expect(b.payers[1].id).toBe(a.payers[1].id);
  });

  it("a caller without a browser id pays at the address, and cannot claim one", async () => {
    const a = await who({ "cf-connecting-ip": "203.0.113.9", "x-cidx-browser": browser, "x-cidx-subject": "acct:12345678" });
    expect(ids(a)).toEqual(["direct=0.1", "net=1"]);
    const page = await who({ "cf-connecting-ip": "203.0.113.9", "sec-fetch-site": "same-site" });
    expect(ids(page)).toEqual(["net=1"]);
    expect(page.payers[0].id).toBe(a.payers[1].id);
    expect(JSON.stringify(a)).not.toContain("203.0.113.9");
  });

  it("every key of an account, and its session, share one ledger", async () => {
    const db = { prepare: () => ({ bind: (h: unknown) => ({ first: async <T,>() => ({ id: `k-${String(h).slice(0, 4)}`, user_id: "12345678-aaaa", expires_at: null, revoked_at: null }) as T }) }) };
    const a = await who({ authorization: "Bearer sk_live_first_key" }, false, db);
    const b = await who({ "x-singlet-key": "sk_live_second_key" }, false, db);
    const c = await who({ "x-cidx-subject": "acct:12345678-aaaa" }, true);
    expect(ids(a)).toEqual(["acct=1"]);
    expect(a.payers).toEqual(b.payers);
    expect(a.payers).toEqual(c.payers);
  });

  it("an IPv6 subscriber is one address", () => {
    expect(normalizeIp("2001:db8:1:2:aaaa::1")).toBe(normalizeIp("2001:0db8:1:2:ffff:1:2:3"));
    expect(normalizeIp("2001:db8:1:3::1")).not.toBe(normalizeIp("2001:db8:1:2::1"));
    expect(normalizeIp("203.0.113.9")).toBe("203.0.113.9");
  });

  it("clearing cookies does not start again: new browsers stop at the network's dollar", async () => {
    let ran = 0;
    for (let i = 0; i < 20; i++) {
      const s = await who({ "x-cidx-client-ip": "203.0.113.77", "x-cidx-browser": String(i).padStart(22, "x") }, true);
      try {
        for (;;) {
          await new Meter(ns, s, waitUntil).charge(20_000);
          ran++;
        }
      } catch (e) {
        await drain();
        expect(e).toBeInstanceOf(AllowanceUsed);
      }
    }
    expect(ran).toBe(50);
  });

  it("the request rate also counts the network", async () => {
    const seen: string[] = [];
    const rl = { anon: { limit: async (o: { key: string }) => (seen.push(o.key), { success: true }) }, key: { limit: async (o: { key: string }) => (seen.push(o.key), { success: !o.key.startsWith("net:") }) } };
    const s = await who({ "x-cidx-client-ip": "203.0.113.9", "x-cidx-browser": browser }, true);
    await expect(rateLimit(rl, s)).rejects.toThrow(/Too many/);
    expect(seen).toEqual([s.id, s.network]);
  });
});

// ── through the Worker's routes, over the cell-index fixture ────────────────

const FIX = join(__dirname, "fixtures", "cidx");
class FixtureBucket implements R2BucketLike {
  async get(key: string, options?: { range?: { offset?: number; length?: number } }) {
    let o: Uint8Array;
    try {
      if (!statSync(join(FIX, key)).isFile()) return null;
      o = new Uint8Array(readFileSync(join(FIX, key)));
    } catch {
      return null;
    }
    const a = options?.range?.offset ?? 0;
    const body = o.slice(a, options?.range?.length != null ? a + options.range.length : o.length);
    return {
      size: o.length,
      httpEtag: '"x"',
      range: options?.range ? { offset: a, length: body.length } : undefined,
      body: new Blob([body]).stream(),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
      writeHttpMetadata: () => undefined,
    } as unknown as R2ObjectBodyLike;
  }
  async head(key: string) {
    return (await this.get(key)) as never;
  }
}

describe("the routes", () => {
  const routes = (o: Partial<CidxDeps> = {}): CidxDeps => ({ bucket: new FixtureBucket(), cache: null, waitUntil, quota: ns, internalSecret: SECRET, ...o });
  const query = (d: CidxDeps, headers: Record<string, string> = {}, where: unknown = { ranges: { n_umi: [0, null] } }) =>
    handleCidx(new Request("https://data.singlet.bio/s1/cidx/query", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.5", ...headers }, body: JSON.stringify({ where }) }), d);
  const meter = (d: CidxDeps, body: unknown, headers: Record<string, string> = {}) =>
    handleCidx(new Request("https://data.singlet.bio/s1/cidx/_meter", { method: "POST", headers: { "x-cidx-internal": SECRET, "x-cidx-client-ip": "203.0.113.5", ...headers }, body: JSON.stringify(body) }), d);
  const acct = { "x-cidx-subject": "acct:12345678" };

  it("a query is charged to both payers and says the percent, readable by a page", async () => {
    const d = routes();
    const res = await query(d);
    expect(res.status).toBe(200);
    expect(Number(res.headers.get(USAGE_HEADER))).toBeGreaterThan(0);
    expect(res.headers.get("access-control-expose-headers")).toContain(USAGE_HEADER);
    await drain();
    const [own] = [...ns.stores.keys()].filter((k) => k.startsWith("direct:"));
    const [net] = [...ns.stores.keys()].filter((k) => k.startsWith("net:"));
    expect(ns.used(own)).toBeGreaterThan(0);
    expect(ns.used(net)).toBe(ns.used(own));
  });

  it("refuses with 429 allowance_used, signed out and signed in", async () => {
    const d = routes({ limitsOverride: '{"monthly":{"direct":0.000001,"account":0.000001}}' });
    expect((await query(d)).status).toBe(200);
    await drain();
    const res = await query(d);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(await res.json()).toMatchObject({ error: "allowance_used", signed_in: false, percent: 100, message: "You have used the free amount for this month. Sign in (free) to keep going." });
    const h = { "x-cidx-internal": SECRET, ...acct };
    expect((await query(d, h)).status).toBe(200);
    await drain();
    expect(await (await query(d, h)).json()).toMatchObject({ error: "allowance_used", signed_in: true });
  });

  it("_meter answers only the website", async () => {
    expect((await handleCidx(new Request("https://data.singlet.bio/s1/cidx/_meter", { method: "POST", body: '{"op":"status"}' }), routes())).status).toBe(404);
    expect((await meter(routes({ quota: null }), { op: "status" })).status).toBe(503);
    expect((await meter(routes(), { op: "nope" })).status).toBe(400);
    expect((await meter(routes(), { op: "charge", micros: 2e6 })).status).toBe(400);
  });

  it("_meter reads, charges, reserves and settles", async () => {
    const d = routes();
    expect(await (await meter(d, { op: "status" }, acct)).json()).toMatchObject({ signed_in: true, percent: 0, shared_percent: null });
    expect(await (await meter(d, { op: "charge", micros: 100_000 }, acct)).json()).toMatchObject({ percent: 10 });
    const held = (await (await meter(d, { op: "reserve", micros: 500_000 }, acct)).json()) as { percent: number; id: string };
    expect(held.percent).toBe(60);
    await meter(d, { op: "settle", id: held.id, reserved: 500_000, micros: 200_000 }, acct);
    await drain();
    expect(await (await meter(d, { op: "status" }, acct)).json()).toMatchObject({ percent: 30 });
    const out = (await (await meter(d, { op: "charge", micros: 10_000 }, { "x-cidx-browser": "d".repeat(22) })).json()) as Record<string, unknown>;
    expect(out).toMatchObject({ signed_in: false, percent: 10, shared_percent: 1 });
  });

  const manifest = (d: CidxDeps, gse: string, headers: Record<string, string> = {}) =>
    meteredGet(new Request(`https://data.singlet.bio/s1/m/${gse}.json`, { headers: { "cf-connecting-ip": "203.0.113.6", ...headers } }), d);

  it("whole files are free: an object GET never reaches the ledger", async () => {
    const d = routes({ limitsOverride: '{"monthly":{"direct":0,"network":0}}' });
    for (let i = 0; i < 20; i++) expect((await meteredGet(new Request("https://data.singlet.bio/s1/cidx/current.json", { headers: { "cf-connecting-ip": "203.0.113.6" } }), d)).status).toBe(200);
    await drain();
    expect(ns.calls).toEqual([]);
  });

  it("counts studies opened per person per day: 100 signed out, a repeat is free, the 101st is refused", async () => {
    const d = routes();
    for (let i = 1; i <= 100; i++) expect((await manifest(d, `GSE${i}`)).status).not.toBe(429);
    const calls = ns.calls.length;
    expect((await manifest(d, "GSE1")).status).not.toBe(429);
    expect(ns.calls.length).toBe(calls); // remembered in the isolate
    clearDaily();
    expect((await manifest(d, "GSE2")).status).not.toBe(429); // and in the ledger
    const no = await manifest(d, "GSE101");
    expect(no.status).toBe(429);
    const body = (await no.json()) as { error: string; studies_today: number; message: string };
    expect(body.error).toBe("study_limit");
    expect(body.studies_today).toBe(100);
    expect(body.message).toContain("1,000");
    // another address has its own count; the site's own Functions are not counted
    expect((await manifest(d, "GSE101", { "cf-connecting-ip": "203.0.113.77" })).status).not.toBe(429);
    ns.calls = [];
    expect((await manifest(d, "GSE555", { "cf-connecting-ip": "2a06:98c0:3600::103" })).status).not.toBe(429);
    expect(ns.calls).toEqual([]);
  });

  it("a relaxed study limit applies until its end time, then the constants return", async () => {
    const relaxed = routes({ studyLimitRelaxUntil: "2999-01-01T00:00:00Z", studyLimitRelax: '{"signedOut": 150, "signedIn": 150}' });
    for (let i = 1; i <= 150; i++) expect((await manifest(relaxed, `GSE${i}`)).status).not.toBe(429);
    const no = await manifest(relaxed, "GSE151");
    expect(no.status).toBe(429);
    expect(((await no.json()) as { studies_today: number }).studies_today).toBe(150);
    const expired = routes({ studyLimitRelaxUntil: "2000-01-01T00:00:00Z", studyLimitRelax: '{"signedOut": 150, "signedIn": 150}' });
    const other = { "cf-connecting-ip": "203.0.113.88" };
    for (let i = 1; i <= 100; i++) expect((await manifest(expired, `GSE${i}`, other)).status).not.toBe(429);
    expect((await manifest(expired, "GSE101", other)).status).toBe(429);
  });

  it("paid work stops for everyone at the daily ceiling, and plain downloads go on", async () => {
    const d = routes({ limitsOverride: '{"daily":0.001}' });
    noteSpend(ns, 2 * SPEND_FLUSH_MICROS, 1000, waitUntil);
    await drain();
    expect(ceilingReached()).toBe(true);
    const r = await query(d);
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: string }).error).toBe("daily_ceiling");
    expect((await manifest(d, "GSE7")).status).not.toBe(503);
  });

  it("scripts asking the server to gather or export cells are told to download whole samples", async () => {
    const d = routes();
    for (const e of ["gather", "export"]) {
      const r = await handleCidx(new Request(`https://data.singlet.bio/s1/cidx/${e}`, { method: "POST", headers: { "cf-connecting-ip": "203.0.113.5" }, body: "{}" }), d);
      expect(r.status).toBe(410);
      expect(((await r.json()) as { message: string }).message).toContain("singlet.load");
    }
    // the site's own viewers still reach it
    const site = await handleCidx(new Request("https://data.singlet.bio/s1/cidx/export", { method: "POST", headers: { origin: "https://singlet.bio", "cf-connecting-ip": "203.0.113.5" }, body: "{}" }), d);
    expect(site.status).not.toBe(410);
  });

  it("D-218: the pipeline token opens studies without counting them; a wrong token counts as anyone", async () => {
    const token = "p".repeat(48);
    const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const d = routes();
    d.pipelineTokenSha256 = sha;
    for (let i = 0; i < 150; i++) expect((await manifest(d, `GSE${i + 1}`, { [PIPELINE_HEADER]: token })).status).not.toBe(429);
    expect(ns.calls).toEqual([]);
    let status = 200;
    for (let i = 0; i < 150 && status !== 429; i++) status = (await manifest(d, `GSE${i + 1}`, { [PIPELINE_HEADER]: "q".repeat(48) })).status;
    expect(status).toBe(429);
    expect((await manifest(d, "GSE999", { [PIPELINE_HEADER]: token })).status).not.toBe(429);
    expect(await isPipeline(new Request("https://x/", { headers: { [PIPELINE_HEADER]: token } }), { pipelineTokenSha256: null })).toBe(false);
    expect(await isPipeline(new Request("https://x/", { headers: { [PIPELINE_HEADER]: token } }), { pipelineTokenSha256: "abc" })).toBe(false);
  }, 60_000);
});
