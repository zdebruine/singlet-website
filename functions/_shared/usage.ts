/**
 * The website's side of the monthly cap (usage-cap.ts; docs/USAGE-CAP.md). The ledger lives with the data Worker; this file says who is
 * asking, charges the work done here, and reads the percent.
 *
 *   signed in    the account, whatever it used: session, API key or connected assistant
 *   signed out   a random browser id in a signed cookie, plus the network address
 *
 * The cookie is set only when a page of this site (or a link opened in a browser) first uses something metered, holds nothing but the id,
 * and ends with the calendar month, when its ledger is erased too. Callers without a browser are counted by address alone.
 *
 * Everything here fails open: if the data Worker does not answer, or is an older one without the route, the request goes ahead and the
 * percent is unknown (null). Its own caps per request and per minute still hold.
 */
import type { AppEnv, WaitUntil } from "./env";
import { CORS_HEADERS } from "./cors";
import type { Identity } from "./identity";
import { randomToken, readCookie } from "./session";
import { configureS1, s1Url } from "./s1-urls";
import { allowanceUsedBody, USAGE_HEADER, usageMonth, usageResetsAt, type AllowanceUsedBody } from "./usage-cap";

export const BROWSER_COOKIE = "__Host-singlet_browser";

/** What the Functions themselves cost, in micro-dollars at list price, measured on production 2026-12-16 (docs/USAGE-CAP.md). */
export const SITE_COST_MICROS = {
  /** one MCP tool call: the request, its CPU, D1 reads and the eight or so rows of counters and log it writes */
  tool: 25,
  /** one cell search, contrast, slice or export planned here: the request and its CPU */
  cells: 5,
  /** the rows the service-wide AI cap writes around a model call */
  model: 8,
};

/** A signed-out caller, as the ledger sees them. */
export interface Visitor {
  ip: string | null;
  /** browser id, when the request comes from a browser on this site */
  browser: string | null;
  /** Set-Cookie for an id made for this request; sent only if something metered was used */
  cookie: string | null;
  used: boolean;
}

type SecretEnv = Pick<AppEnv, "CIDX_INTERNAL_SECRET" | "S1_ORIGIN">;

/** The signature covers the month, so an id stops being valid when its ledger is erased. */
async function sign(secret: string, id: string, month: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`singlet-browser|${month}|${id}`)));
  return btoa(String.fromCharCode(...mac.subarray(0, 18))).replace(/\+/g, "-").replace(/\//g, "_");
}

/** The signed-out caller behind a request. `fromSite`: a page of this site made it. */
export async function visitorOf(request: Request, env: SecretEnv, fromSite: boolean, now = Date.now()): Promise<Visitor> {
  const v: Visitor = { ip: request.headers.get("cf-connecting-ip"), browser: null, cookie: null, used: false };
  const secret = env.CIDX_INTERNAL_SECRET;
  if (!secret) return v;
  const month = usageMonth(now);
  const m = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{24})$/.exec(readCookie(request, BROWSER_COOKIE) ?? "");
  if (m && (await sign(secret, m[1], month)) === m[2]) v.browser = m[1];
  // a download link opened in a browser is a navigation, not a fetch from one of our pages
  else if (fromSite || request.headers.get("sec-fetch-mode") === "navigate") {
    v.browser = randomToken(16);
    const maxAge = Math.max(60, Math.floor((usageResetsAt(now) - now) / 1000));
    v.cookie = `${BROWSER_COOKIE}=${v.browser}.${await sign(secret, v.browser, month)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
  }
  return v;
}

/** Headers that tell the data Worker who is asking, so its work counts against them. Null without the shared secret. */
export function trustedHeaders(env: SecretEnv, identity: Identity): Record<string, string> | null {
  if (!env.CIDX_INTERNAL_SECRET) return null;
  const h: Record<string, string> = { "x-cidx-internal": env.CIDX_INTERNAL_SECRET };
  if (identity.kind !== "anonymous") h["x-cidx-subject"] = `acct:${identity.userId}`;
  else if (identity.visitor) {
    if (identity.visitor.ip) h["x-cidx-client-ip"] = identity.visitor.ip;
    if (identity.visitor.browser) h["x-cidx-browser"] = identity.visitor.browser;
    identity.visitor.used = true;
  }
  return h;
}

/** Adds the browser cookie to an answer that used something metered. Call it outside any shared cache. */
export function withBrowserCookie(identity: Identity, res: Response): Response {
  if (identity.kind !== "anonymous" || !identity.visitor?.used || !identity.visitor.cookie) return res;
  const headers = new Headers(res.headers);
  headers.append("Set-Cookie", identity.visitor.cookie);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// ── the ledger ──────────────────────────────────────────────────────────────

export interface MeterState {
  signed_in: boolean;
  percent: number | null;
  shared_percent: number | null;
  resets_at: string;
  id?: string;
}
export type MeterResult = { state: "ok"; usage: MeterState } | { state: "used"; refusal: AllowanceUsedBody } | { state: "unknown" };

const TIMEOUT_MS = 3000;
/** After an answer that shows the route is missing, do not ask again for a while. */
let missingUntil = 0;
export function forgetMissingMeter(): void {
  missingUntil = 0;
}

type MeterOp = { op: "status" } | { op: "charge" | "add" | "reserve"; micros: number } | { op: "settle"; id: string; reserved: number; micros: number };

export async function meter(env: SecretEnv, identity: Identity, body: MeterOp): Promise<MeterResult> {
  const visitorUsed = identity.kind === "anonymous" ? identity.visitor?.used : undefined;
  const trusted = trustedHeaders(env, identity);
  // reading the meter is free, so it is no reason to set a cookie
  if (body.op === "status" && identity.kind === "anonymous" && identity.visitor) identity.visitor.used = !!visitorUsed;
  if (!trusted || Date.now() < missingUntil) return { state: "unknown" };
  configureS1(env);
  try {
    const res = await fetch(s1Url("s1/cidx/_meter"), { method: "POST", headers: { ...trusted, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 404 || res.status === 405) missingUntil = Date.now() + 5 * 60_000;
    const j = (await res.json().catch(() => null)) as (MeterState & { error?: string }) | null;
    if (res.status === 200 && j && "percent" in j) return { state: "ok", usage: j };
    if (res.status === 429 && (j?.error === "allowance_used" || j?.error === "rate_limited")) return { state: "used", refusal: j as unknown as AllowanceUsedBody };
  } catch {
    /* fail open */
  }
  return { state: "unknown" };
}

/** Charge work of a known price before doing it. The refusal when the month's allowance is used, else null. */
export async function chargeOrRefuse(env: SecretEnv, identity: Identity, micros: number): Promise<AllowanceUsedBody | null> {
  const r = await meter(env, identity, { op: "charge", micros });
  return r.state === "used" ? r.refusal : null;
}

/** Charge this Function's share of work the data Worker already checks and charges, without making the caller wait. */
export function chargeLater(env: SecretEnv, identity: Identity, waitUntil: WaitUntil, micros: number): void {
  waitUntil(meter(env, identity, { op: "add", micros }));
}

/** 429 in the shape every route uses. */
export function allowanceResponse(body: AllowanceUsedBody = allowanceUsedBody(true)): Response {
  return new Response(JSON.stringify(body), { status: 429, headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store", [USAGE_HEADER]: String(body.percent) } });
}
