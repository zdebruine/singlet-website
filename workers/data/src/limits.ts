/**
 * Who is asking, who pays for it, and what one request may take (singlet-bio docs/format-s1-cell-index.md section 8). Three layers:
 *   1. per-request caps (10,000 cells, 10 studies, planned bytes and reads, rows scanned, $0.01 worst case): always on, no state;
 *   2. request rate: the Workers Rate Limiting bindings CIDX_RL_ANON / CIDX_RL_KEY (per location, approximate) when bound;
 *   3. the monthly cap per person: the ledger in ledger.ts, when its Durable Object is bound. docs/USAGE-CAP.md explains it.
 * Missing bindings switch their layer off (local tests, first deploy); the caps in (1) still bound every request.
 *
 * Payers: `acct:<user>` for a signed-in account, with every API key and connected assistant it has; else the caller's own ledger and the
 * one everybody signed out on the same network address shares (`net:<address hash>`). The caller's own ledger is `web:<browser id>` when
 * the website vouches for a browser (its signed cookie), and `direct:<address hash>` for calls from outside the site.
 */
import { CidxError } from "./cidx";
import { MONTHLY_USD, normalizeIp, type MonthlyUsd } from "../../../functions/_shared/usage-cap";

/**
 * Per-request caps hold for every caller: whatever one request asks, its worst-case Cloudflare cost stays under `maxCostUsd`
 * (every read missing the cache and starting a fill; singlet-bio docs/format-s1-cell-index-costs.md section 3). Request rates are not
 * here: they are the `simple.limit` of the CIDX_RL_ANON / CIDX_RL_KEY bindings in wrangler.toml.
 */
export interface TierLimits {
  /** cells per query answer and per gather (a sample when more match) */
  maxCellsPerRequest: number;
  /** studies one request's cells may come from (the most relevant ones when more match) */
  maxStudiesPerRequest: number;
  maxSamplesPerGather: number;
  maxBytesPerGather: number;
  maxReadsPerRequest: number;
  maxRowsScanned: number;
  maxCostUsd: number;
}

const PER_REQUEST = {
  maxCellsPerRequest: 10_000,
  maxStudiesPerRequest: 10,
  maxSamplesPerGather: 2_000,
  maxBytesPerGather: 1024 * 1024 * 1024,
  maxReadsPerRequest: 4_000,
  maxCostUsd: 0.01,
};

export const DEFAULT_LIMITS: Record<"anon" | "key", TierLimits> = {
  anon: { ...PER_REQUEST, maxRowsScanned: 8_000_000 },
  key: { ...PER_REQUEST, maxRowsScanned: 32_000_000 },
};

/** `CIDX_LIMITS` (a JSON var: {"anon": {...}, "key": {...}, "monthly": {...}}) overrides any field. */
export function limitsFor(tier: "anon" | "key", override?: string | null): TierLimits {
  const base = { ...DEFAULT_LIMITS[tier] };
  if (!override) return base;
  try {
    const o = JSON.parse(override) as Record<string, Partial<TierLimits>>;
    for (const [k, v] of Object.entries(o[tier] ?? {})) {
      if (k in base && Number.isFinite(Number(v)) && Number(v) >= 0) (base as Record<string, number>)[k] = Number(v);
    }
  } catch {
    /* a bad override keeps the defaults */
  }
  return base;
}

/** The monthly limits in USD, with any override. */
export function monthlyLimits(override?: string | null): MonthlyUsd {
  const base = { ...MONTHLY_USD };
  try {
    const o = (JSON.parse(override || "{}") as { monthly?: Record<string, unknown> }).monthly ?? {};
    for (const k of Object.keys(base) as (keyof MonthlyUsd)[]) if (typeof o[k] === "number" && (o[k] as number) >= 0) base[k] = o[k] as number;
  } catch {
    /* a bad override keeps the defaults */
  }
  return base;
}

/**
 * The most the whole site spends on paid server work (counts, row scans, the site's decoders, model readings) in one UTC day, in USD.
 * Downloads of whole files are not paid work. `CIDX_LIMITS` {"daily": n} overrides it; 0 switches the ceiling off.
 */
export const DAILY_CEILING_USD = 3;

export function dailyCeilingUsd(override?: string | null): number {
  try {
    const d = (JSON.parse(override || "{}") as { daily?: unknown }).daily;
    if (typeof d === "number" && d >= 0) return d;
  } catch {
    /* a bad override keeps the default */
  }
  return DAILY_CEILING_USD;
}

export interface Payer {
  id: string;
  /** micro-dollars a month */
  limit: number;
}
export interface Subject {
  /** what the request rate is counted on */
  id: string;
  tier: "anon" | "key";
  signedIn: boolean;
  payers: Payer[];
  /** signed out: the shared network ledger, which also has a request rate so that new browser ids do not multiply it */
  network?: string;
}

export interface D1Like {
  prepare(sql: string): { bind(...args: unknown[]): { first<T>(): Promise<T | null> } };
}

async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const keyMemo = new Map<string, { at: number; id: string | null }>();

export interface IdentifyOptions {
  /** the request carries this Worker's internal secret: the website calling on behalf of someone */
  trusted?: boolean;
  monthly?: MonthlyUsd;
  /** mixed into address hashes, so they cannot be reversed from the source */
  salt?: string | null;
  now?: number;
}

/**
 * From the website (`trusted`), `x-cidx-subject: acct:<account id>` names a signed-in account, `x-cidx-browser` the id in a visitor's signed
 * cookie, and `x-cidx-client-ip` their address, so work done through the site counts against the visitor, not against the site.
 */
export async function identify(request: Request, db: D1Like | null, o: IdentifyOptions = {}): Promise<Subject> {
  const { trusted = false, monthly = MONTHLY_USD, now = Date.now() } = o;
  const payer = (id: string, usd: number): Payer => ({ id, limit: usd * 1e6 });
  const account = (id: string): Subject => ({ id, tier: "key", signedIn: true, payers: [payer(id, monthly.account)] });
  if (trusted) {
    const acct = /^acct:([A-Za-z0-9-]{8,64})$/.exec(request.headers.get("x-cidx-subject") ?? "");
    if (acct) return account(`acct:${acct[1]}`);
  }
  const auth = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S{8,200})$/i.exec(auth);
  const key = m ? m[1] : request.headers.get("x-singlet-key");
  if (key) {
    if (!db) throw new CidxError(503, "keys_unavailable", "API keys cannot be checked here; send the request without a key for the anonymous allowance.");
    const hash = await sha256Hex(key);
    let hit = keyMemo.get(hash);
    if (!hit || now - hit.at > 60_000) {
      let id: string | null = null;
      try {
        const row = await db.prepare("SELECT id, user_id, expires_at, revoked_at FROM api_keys WHERE key_hash = ?1").bind(hash).first<{ id: string; user_id?: string | null; expires_at: string | null; revoked_at: string | null }>();
        if (row && !row.revoked_at && !(row.expires_at && Date.parse(row.expires_at) <= now)) id = row.user_id ? `acct:${row.user_id}` : `key:${row.id}`;
      } catch {
        throw new CidxError(503, "keys_unavailable", "API keys cannot be checked right now. Try again in a minute.");
      }
      hit = { at: now, id };
      if (keyMemo.size > 5000) keyMemo.clear();
      keyMemo.set(hash, hit);
    }
    if (!hit.id) throw new CidxError(401, "bad_key", "Unknown, revoked or expired API key. Create one at https://singlet.bio/account.");
    return account(hit.id);
  }
  const fwd = trusted ? request.headers.get("x-cidx-client-ip") : null;
  const ip = normalizeIp((fwd && /^[0-9a-fA-F:.]{2,45}$/.test(fwd) ? fwd : null) ?? request.headers.get("cf-connecting-ip") ?? "0.0.0.0");
  const hash = (await sha256Hex(`singlet-cidx-v2|${o.salt ?? ""}|${ip}`)).slice(0, 32);
  const network = `net:${hash}`;
  const shared = payer(network, monthly.network);
  const anon = (own: Payer | null): Subject => ({ id: own?.id ?? network, tier: "anon", signedIn: false, payers: own ? [own, shared] : [shared], network });
  const browser = trusted ? /^[A-Za-z0-9_-]{16,64}$/.exec(request.headers.get("x-cidx-browser") ?? "") : null;
  if (browser) return anon(payer(`web:${browser[0]}`, monthly.browser));
  // a page of the site fetching from this host itself: its cookie does not travel here, so only the shared ledger can count it
  if (!trusted && request.headers.get("sec-fetch-site") === "same-site") return anon(null);
  return anon(payer(`direct:${hash}`, monthly.direct));
}

export interface RateLimiterLike {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}

export async function rateLimit(rl: { anon?: RateLimiterLike | null; key?: RateLimiterLike | null } | null | undefined, subject: Subject): Promise<void> {
  if (!rl) return;
  const own = subject.tier === "key" ? rl.key : rl.anon;
  const checks = [own?.limit({ key: subject.id }), subject.network && subject.network !== subject.id ? rl.key?.limit({ key: subject.network }) : null];
  try {
    if ((await Promise.all(checks)).some((r) => r && !r.success)) throw new CidxError(429, "rate_limited", "Too many cell-index requests; wait a minute.");
  } catch (e) {
    if (e instanceof CidxError) throw e;
    // fail open: the per-request caps still hold
  }
}
