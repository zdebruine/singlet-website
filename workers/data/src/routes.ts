/**
 * The POST endpoints of the cell index: `/s1/cidx/query`, `/s1/cidx/gather`, `/s1/cidx/export` (decoded cells: src/export.ts), and two behind
 * the internal secret: `/s1/cidx/_part` (fan-out) and `/s1/cidx/_meter` (the website's charges and the usage meter). Each is also answered
 * under `/v2/` (transition). Also the sampled charge for GETs of objects (`meteredGet`).
 * Runtime-neutral like handler.ts: index.ts passes the bindings, the tests pass fakes.
 */
import { countOps, handle, type Deps } from "./handler";
import { CidxError, newStats, OverBudget, PRICE, runQuery, spentMicros, type QueryBody } from "./cidx";
import { runExport, type ExportBody } from "./export";
import { runGather, runPart, type GatherBody, type Read } from "./gather";
import { AllowanceUsed, ceilingReached, Meter, nextUtcDay, noteSpend, openStudy, type QuotaNamespaceLike, type UsageState } from "./ledger";
import { dailyCeilingUsd, identify, limitsFor, monthlyLimits, rateLimit, type D1Like, type RateLimiterLike, type Subject } from "./limits";
import { LIMITS } from "../../../functions/_shared/product-limits";
import { allowanceUsedBody, USAGE_HEADER } from "../../../functions/_shared/usage-cap";

const CIDX_ENDPOINTS = ["query", "gather", "export", "_part", "_meter"];
export const CIDX_PATHS = new Set(CIDX_ENDPOINTS.flatMap((e) => [`/s1/cidx/${e}`, `/v2/cidx/${e}`]));
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface CidxDeps extends Deps {
  db?: D1Like | null;
  rateLimiter?: { anon?: RateLimiterLike | null; key?: RateLimiterLike | null } | null;
  quota?: QuotaNamespaceLike | null;
  /** service binding to this Worker, for splitting big gathers */
  self?: { fetch(input: string, init?: RequestInit): Promise<Response> } | null;
  internalSecret?: string | null;
  limitsOverride?: string | null;
  fanoutMin?: number;
  /** tests: the draw that decides whether a GET is sampled */
  random?: () => number;
  /** D-218: SHA-256 (hex) of the pipeline token kept on Clipper; object GETs carrying the token skip the usage ledger */
  pipelineTokenSha256?: string | null;
  /** Temporary relief of the daily study limit: ISO time it ends (var STUDY_LIMIT_RELAX_UNTIL) */
  studyLimitRelaxUntil?: string | null;
  /** ... and the relaxed numbers, JSON `{"signedOut": n, "signedIn": m}` (var STUDY_LIMIT_RELAX) */
  studyLimitRelax?: string | null;
}

export interface StudyLimits {
  signedOut: number;
  signedIn: number;
}

/**
 * Studies a person may open today. While `now` is before `relaxUntil`, the numbers in `relax` apply; after it, or when either is missing or
 * malformed, the constants in product-limits.ts apply unchanged.
 */
export function studyLimits(relaxUntil: string | null | undefined, relax: string | null | undefined, now = Date.now()): StudyLimits {
  const base = { signedOut: LIMITS.studiesPerDay.signedOut, signedIn: LIMITS.studiesPerDay.signedIn };
  if (!relaxUntil || !relax) return base;
  const until = Date.parse(relaxUntil);
  if (!Number.isFinite(until) || !(now < until)) return base;
  let v: unknown;
  try {
    v = JSON.parse(relax);
  } catch {
    return base;
  }
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;
  if (!v || typeof v !== "object") return base;
  const { signedOut, signedIn } = v as Record<string, unknown>;
  if (!ok(signedOut) || !ok(signedIn)) return base;
  return { signedOut, signedIn };
}

/** The header our own pipeline (cell-index builder, packers) sends with the token whose digest is PIPELINE_TOKEN_SHA256 (D-218). */
export const PIPELINE_HEADER = "x-singlet-pipeline";

/** True when the request carries the pipeline token: its SHA-256 equals the configured digest (compared in constant time). */
export async function isPipeline(request: Request, deps: Pick<CidxDeps, "pipelineTokenSha256">): Promise<boolean> {
  const want = (deps.pipelineTokenSha256 ?? "").trim().toLowerCase();
  const got = request.headers.get(PIPELINE_HEADER);
  if (!/^[0-9a-f]{64}$/.test(want) || !got || got.length < 32 || got.length > 256) return false;
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(got)));
  const w = new Uint8Array(want.match(/../g)!.map((h) => parseInt(h, 16)));
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= d[i] ^ w[i];
  return diff === 0;
}

/** Held before anything is read: covers a count or a small scan whole, so most requests ask the ledger once before and once after. */
export const FIRST_HOLD_MICROS = 50;

function cors(h: Headers): Headers {
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Expose-Headers", "X-Gather-Bytes, X-Gather-Reads, X-Gather-Cells, X-Export-Cells, X-Export-Genes, X-Export-Nnz, X-Export-Ms, " + USAGE_HEADER + ", Content-Disposition, Retry-After");
  h.set("X-Served-By", "singlet-data");
  h.set("X-Content-Type-Options", "nosniff");
  return h;
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: cors(new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra })) });
}

export function cidxPreflight(): Response {
  const h = cors(new Headers());
  h.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Singlet-Key");
  h.set("Access-Control-Max-Age", "86400");
  return new Response(null, { status: 204, headers: h });
}

async function readBody<T>(request: Request): Promise<T> {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > MAX_BODY_BYTES) throw new CidxError(413, "body_too_large", `Request bodies are at most ${MAX_BODY_BYTES} bytes.`);
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new CidxError(413, "body_too_large", `Request bodies are at most ${MAX_BODY_BYTES} bytes.`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new CidxError(400, "bad_json", "The body must be JSON.");
  }
}

function isTrusted(request: Request, deps: CidxDeps): boolean {
  return !!deps.internalSecret && request.headers.get("x-cidx-internal") === deps.internalSecret;
}

type Charge = (usd: number) => Promise<void>;

/** One query, gather or export. `charge` reserves each step's worst case, `stats` collects what was done, `onWork` gets the stream's end. */
async function answer(path: string, request: Request, deps: CidxDeps, subject: Subject, charge: Charge, stats: ReturnType<typeof newStats>, onWork: (p: Promise<unknown>) => void): Promise<Response> {
  const lim = limitsFor(subject.tier, deps.limitsOverride);
  if (path.endsWith("/cidx/query")) {
    const b = await readBody<QueryBody>(request);
    const caps = { maxRowsScanned: lim.maxRowsScanned, maxCells: lim.maxCellsPerRequest, maxStudies: lim.maxStudiesPerRequest, maxCostUsd: lim.maxCostUsd };
    return json(200, await runQuery(deps, b, caps, { beforeScan: charge, stats }));
  }
  const limits = {
    maxCells: lim.maxCellsPerRequest,
    maxStudies: lim.maxStudiesPerRequest,
    maxSamples: lim.maxSamplesPerGather,
    maxBytes: lim.maxBytesPerGather,
    maxReads: lim.maxReadsPerRequest,
    maxCostUsd: lim.maxCostUsd,
    maxRowsScanned: lim.maxRowsScanned,
  };
  if (path.endsWith("/cidx/export")) {
    const r = await runExport({ deps, limits, charge, stats, waitUntil: onWork }, await readBody<ExportBody>(request));
    cors(r.headers);
    return r;
  }
  const { internalSecret: secret, self } = deps;
  const fanout =
    self && secret
      ? (reads: Read[]) => self.fetch("https://data.singlet.bio/s1/cidx/_part", { method: "POST", headers: { "x-cidx-internal": secret, "content-type": "application/json" }, body: JSON.stringify({ reads }) })
      : null;
  const r = await runGather({ deps, limits, charge, stats, fanout, fanoutMin: deps.fanoutMin, waitUntil: onWork }, await readBody<GatherBody>(request));
  cors(r.headers);
  return r;
}

// ── the website's side of the ledger ────────────────────────────────────────

export interface MeterRequest {
  /** status: read; charge: check and add a known price; add: the same without the check; reserve / settle: around work of unknown price (a model reading) */
  op: "status" | "charge" | "add" | "reserve" | "settle";
  micros?: number;
  /** settle: the id and amount `reserve` was given */
  id?: string;
  reserved?: number;
}
export interface MeterAnswer extends UsageState {
  id?: string;
}

/** What one call of this route costs besides the ledger: a Worker request and about a millisecond. */
const METER_CALL_MICROS = (PRICE.request + PRICE.cpuMs) * 1e6;

async function handleMeter(request: Request, deps: CidxDeps): Promise<Response> {
  const b = await readBody<MeterRequest>(request);
  const subject = await identify(request, deps.db ?? null, { trusted: true, monthly: monthlyLimits(deps.limitsOverride), salt: deps.internalSecret });
  const micros = Number(b.micros ?? 0);
  if (!(micros >= 0 && micros <= 1e6)) throw new CidxError(400, "bad_request", "`micros` is 0 to 1,000,000.");
  const id = typeof b.id === "string" && /^[0-9a-f-]{36}$/.test(b.id) ? b.id : undefined;
  const meter = new Meter(deps.quota, subject, deps.waitUntil, id);
  if (!deps.quota) return json(503, { error: "no_ledger", message: "The usage ledger is not bound." });
  if ((b.op === "charge" || b.op === "reserve") && ceilingReached()) return ceilingResponse();
  if (b.op === "charge" || b.op === "add" || b.op === "settle") noteSpend(deps.quota, micros, dailyCeilingUsd(deps.limitsOverride) * 1e6, deps.waitUntil);
  if (b.op === "charge") await meter.charge(micros + METER_CALL_MICROS);
  else if (b.op === "add") await meter.add(micros + METER_CALL_MICROS);
  else if (b.op === "reserve") await meter.reserve(micros);
  else if (b.op === "settle") {
    if (!id) throw new CidxError(400, "bad_request", "`id` is the one `reserve` answered with.");
    meter.resume(Number(b.reserved) || 0);
    meter.settle(micros + 2 * METER_CALL_MICROS);
  } else if (b.op === "status") await meter.status();
  else throw new CidxError(400, "bad_request", "`op` is status, charge, add, reserve or settle.");
  return json(200, { ...meter.state(), id: meter.id } satisfies MeterAnswer);
}

// ── GET of objects ──────────────────────────────────────────────────────────

/** Every Worker on Cloudflare fetches from this address, this site's own pages and API among them. It is nobody's, so it is not counted. */
const WORKERS_EGRESS = /^2a06:98c0:3600:/i;
/** A study's manifest: the one file every loader (Python, R, the site) fetches first to open a study. */
const MANIFEST = /^\/(?:s1|v2)\/m\/(GSE\d{1,9})\.json$/;

/** The answer when a person has opened their studies for today. */
export function studyCapResponse(signedIn: boolean, count: number, now = Date.now(), signedInLimit: number = LIMITS.studiesPerDay.signedIn): Response {
  const resets = new Date(nextUtcDay(now)).toISOString();
  const message = signedIn
    ? `You have opened ${count.toLocaleString("en-US")} studies today, the daily limit for an account. More open at ${resets} (midnight UTC).`
    : `You have opened ${count.toLocaleString("en-US")} studies today, the daily limit without an account. Sign in at https://singlet.bio/account and use an API key (SINGLET_API_KEY) to open up to ${signedInLimit.toLocaleString("en-US")} a day, or wait until ${resets} (midnight UTC).`;
  return json(429, { error: "study_limit", message, signed_in: signedIn, studies_today: count, resets_at: resets }, { "Retry-After": String(Math.max(60, Math.ceil((nextUtcDay(now) - now) / 1000))) });
}

/**
 * GET or HEAD of an object. Whole files are free to download and never count against the monthly allowance. Opening a study (fetching its
 * manifest) counts once per person per UTC day against the daily study limit: 100 signed out (per network address), 1,000 with an API key.
 */
export async function meteredGet(request: Request, deps: CidxDeps): Promise<Response> {
  const m = request.method === "GET" ? MANIFEST.exec(new URL(request.url).pathname) : null;
  if (!m || !deps.quota || WORKERS_EGRESS.test(request.headers.get("cf-connecting-ip") ?? "")) return handle(request, deps);
  if (await isPipeline(request, deps)) return handle(request, deps); // D-218: our own pipeline is nobody's usage
  let subject: Subject;
  try {
    subject = await identify(request, deps.db ?? null, { monthly: monthlyLimits(deps.limitsOverride), salt: deps.internalSecret });
  } catch (e) {
    if (e instanceof CidxError && e.status === 401) return json(401, { error: e.code, message: e.message });
    return handle(request, deps); // keys cannot be checked: serve, as signed out would be
  }
  const who = subject.signedIn ? subject.payers[0].id : subject.network ?? subject.id;
  const now = Date.now();
  const limits = studyLimits(deps.studyLimitRelaxUntil, deps.studyLimitRelax, now);
  const limit = subject.signedIn ? limits.signedIn : limits.signedOut;
  const r = await openStudy(deps.quota, who, m[1], limit, now);
  if (!r.ok) return studyCapResponse(subject.signedIn, r.count, now, limits.signedIn);
  return handle(request, deps);
}

/** The answer while today's paid work across everyone is at the ceiling. */
export function ceilingResponse(now = Date.now()): Response {
  const resets = new Date(nextUtcDay(now)).toISOString();
  return json(
    503,
    {
      error: "daily_ceiling",
      message: `Server-side cell work has reached today's limit for the whole site. It opens again at ${resets} (midnight UTC). Downloads of whole samples are unaffected: load them with the singlet package and filter on your computer (https://singlet.bio/docs#downloads).`,
      resets_at: resets,
    },
    { "Retry-After": "600" }
  );
}

/** Pages of the site itself (and its previews) calling from a visitor's browser. */
const SITE_ORIGIN = /^https:\/\/(?:[a-z0-9-]+\.)?(?:singlet\.bio|singlet-4gc\.pages\.dev)$/;
function fromSite(request: Request): boolean {
  return SITE_ORIGIN.test(request.headers.get("origin") ?? "");
}

/** The answer to scripts that ask the server to gather or decode cells. */
export function retiredResponse(): Response {
  return json(410, {
    error: "retired",
    message:
      "The server no longer gathers or decodes cells for scripts. Download the matching samples whole (free) and filter on your computer: in Python, adata = singlet.load([\"GSM...\"]) then subset adata.obs; in R, singlet::singlet_load(c(\"GSM...\")). See https://singlet.bio/docs#downloads.",
    docs: "https://singlet.bio/docs#downloads",
  });
}

export async function handleCidx(request: Request, deps: CidxDeps): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === "OPTIONS") return cidxPreflight();
  if (request.method !== "POST") return json(405, { error: "method_not_allowed", message: "Use POST." }, { Allow: "POST, OPTIONS" });
  try {
    if (path.endsWith("/cidx/_part")) {
      if (!deps.internalSecret || request.headers.get("x-cidx-internal") !== deps.internalSecret) return json(404, { error: "not_found", message: "No such object." });
      const b = await readBody<{ reads: Read[] }>(request);
      return await runPart(countOps(deps), b.reads);
    }
    const trusted = isTrusted(request, deps);
    if (path.endsWith("/cidx/_meter")) {
      if (!trusted) return json(404, { error: "not_found", message: "No such object." });
      return await handleMeter(request, deps);
    }
    // owner decision 2026-12-19: gathering and decoding cells is retired for scripts; the site's own viewers keep it under the ceiling
    const decodes = path.endsWith("/cidx/gather") || path.endsWith("/cidx/export");
    if (decodes && !trusted && !fromSite(request) && !(await isPipeline(request, deps))) return retiredResponse();
    if (ceilingReached()) return ceilingResponse();
    const subject = await identify(request, deps.db ?? null, { trusted, monthly: monthlyLimits(deps.limitsOverride), salt: deps.internalSecret });
    await rateLimit(deps.rateLimiter, subject);
    const meter = new Meter(deps.quota, subject, deps.waitUntil);
    await meter.reserve(FIRST_HOLD_MICROS);
    const stats = newStats();
    const counted = countOps(deps);
    let work: Promise<unknown> | null = null;
    try {
      const res = await answer(path, request, counted, subject, (usd) => meter.reserve(usd * 1e6), stats, (p) => {
        work = p;
        deps.waitUntil(p);
      });
      const percent = meter.state().percent;
      if (percent !== null) res.headers.set(USAGE_HEADER, String(percent));
      return res;
    } finally {
      // a streamed answer is settled when its last byte is written
      const settle = () => {
        const spent = spentMicros(stats, counted.ops.n);
        meter.settle(spent);
        noteSpend(deps.quota, spent, dailyCeilingUsd(deps.limitsOverride) * 1e6, deps.waitUntil);
      };
      if (work) deps.waitUntil((work as Promise<unknown>).then(settle, settle));
      else settle();
    }
  } catch (e) {
    if (e instanceof OverBudget) return json(e.status, { error: e.code, message: e.message, plan: e.plan });
    if (e instanceof AllowanceUsed) return json(429, e.body, { [USAGE_HEADER]: String(e.body.percent), ...(e.code === "rate_limited" ? { "Retry-After": "15" } : {}) });
    if (e instanceof CidxError) return json(e.status, { error: e.code, message: e.message }, e.status === 429 ? { "Retry-After": "60" } : {});
    console.error("singlet-data cidx:", e instanceof Error ? e.stack ?? e.message : String(e));
    return json(500, { error: "internal_error", message: "The request failed." });
  }
}
