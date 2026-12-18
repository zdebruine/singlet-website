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
import { AllowanceUsed, anyExhausted, isExhausted, Meter, type QuotaNamespaceLike, type UsageState } from "./ledger";
import { identify, limitsFor, monthlyLimits, rateLimit, type D1Like, type RateLimiterLike, type Subject } from "./limits";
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

/** One GET in this many is charged, at this many times its cost: a ledger call for each would cost more than the GET. */
export const GET_SAMPLE = 50;
/** CPU of one object GET, ms. */
const GET_CPU_MS = 2;
/** Every Worker on Cloudflare fetches from this address, this site's own pages and API among them. It is nobody's, so it is not metered. */
const WORKERS_EGRESS = /^2a06:98c0:3600:/i;

/** GET or HEAD of an object with its sampled charge. A caller this isolate knows to be over the cap is refused. */
export async function meteredGet(request: Request, deps: CidxDeps): Promise<Response> {
  if (!deps.quota || request.method === "OPTIONS" || WORKERS_EGRESS.test(request.headers.get("cf-connecting-ip") ?? "")) return handle(request, deps);
  if (await isPipeline(request, deps)) return handle(request, deps); // D-218: our own pipeline is nobody's usage
  const who = () => identify(request, deps.db ?? null, { monthly: monthlyLimits(deps.limitsOverride), salt: deps.internalSecret }).catch(() => null);
  if (anyExhausted()) {
    const subject = await who();
    if (subject && isExhausted(subject.payers)) return json(429, allowanceUsedBody(subject.signedIn), { [USAGE_HEADER]: "100" });
  }
  if ((deps.random ?? Math.random)() >= 1 / GET_SAMPLE) return handle(request, deps);
  const counted = countOps(deps);
  const res = await handle(request, counted);
  deps.waitUntil(
    (async () => {
      const subject = await who();
      if (!subject) return;
      const micros = (PRICE.request + GET_CPU_MS * PRICE.cpuMs + counted.ops.n * PRICE.classB) * 1e6;
      await new Meter(deps.quota, subject, deps.waitUntil).add(GET_SAMPLE * micros);
    })()
  );
  return res;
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
      const settle = () => meter.settle(spentMicros(stats, counted.ops.n));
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
