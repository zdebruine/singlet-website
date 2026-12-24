/**
 * Worker entry for data.singlet.bio/s1/* (and /v2/* once it takes over from the old script). All behaviour lives in ./handler (GET/HEAD of objects) and ./routes (the cell-index POST
 * endpoints), both runtime-neutral and unit-tested in src/test/data-s1-*.test.ts; this file only hands them the bindings.
 */
import { setCacheOrigin, type CacheLike, type R2BucketLike } from "./handler";
import { CidxQuota, type QuotaNamespaceLike } from "./ledger";
import type { D1Like, RateLimiterLike } from "./limits";
import { CIDX_PATHS, handleCidx, meteredGet, type CidxDeps } from "./routes";

export { CidxQuota };

export interface Env {
  /** R2 bucket `singlet-data` (wrangler.toml). Read only: the Worker never writes. */
  DATA: R2Bucket;
  /** D1 `singlet-catalog`, used read-only to check API keys (optional). */
  DB?: D1Database;
  /** Workers Rate Limiting bindings for cell-index requests, anonymous and keyed (optional). */
  CIDX_RL_ANON?: RateLimiterLike;
  CIDX_RL_KEY?: RateLimiterLike;
  /** Durable Object namespace of CidxQuota: the monthly ledger, one object per payer (optional). */
  CIDX_QUOTA?: DurableObjectNamespace;
  /** Service binding to this Worker: splits big gathers across invocations (optional, needs CIDX_INTERNAL_SECRET). */
  SELF?: Fetcher;
  CIDX_INTERNAL_SECRET?: string;
  /** D-218: SHA-256 (hex) of the pipeline token on Clipper (secret); object GETs with X-Singlet-Pipeline: <token> skip the ledger. */
  PIPELINE_TOKEN_SHA256?: string;
  /** Origin used for edge-cache keys; set on every channel but Alpha (wrangler.beta.toml). */
  CACHE_ORIGIN?: string;
  /** JSON overriding DEFAULT_LIMITS in limits.ts and MONTHLY_USD. */
  CIDX_LIMITS?: string;
  /** Reads in a gather plan before it is split across sub-invocations (default 48). */
  CIDX_FANOUT_MIN_READS?: string;
  /** Temporary relief of the daily study limit: ISO time it ends, and JSON `{"signedOut": n, "signedIn": m}` (both needed; see studyLimits). */
  STUDY_LIMIT_RELAX_UNTIL?: string;
  STUDY_LIMIT_RELAX?: string;
}

function edgeCache(): CacheLike | null {
  try {
    return (caches as unknown as { default?: CacheLike }).default ?? null;
  } catch {
    return null;
  }
}

/** R2Bucket.get is overloaded (the onlyIf form can return a body-less object); the handler uses the plain form only. */
function readOnly(bucket: R2Bucket): R2BucketLike {
  return {
    get: (key, options) => bucket.get(key, options as R2GetOptions | undefined),
    head: (key) => bucket.head(key),
  };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    setCacheOrigin(env.CACHE_ORIGIN);
    const deps: CidxDeps = {
      bucket: readOnly(env.DATA),
      cache: edgeCache(),
      waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p),
      db: (env.DB as unknown as D1Like) ?? null,
      rateLimiter: { anon: env.CIDX_RL_ANON ?? null, key: env.CIDX_RL_KEY ?? null },
      quota: (env.CIDX_QUOTA as unknown as QuotaNamespaceLike) ?? null,
      self: env.SELF ?? null,
      internalSecret: env.CIDX_INTERNAL_SECRET ?? null,
      pipelineTokenSha256: env.PIPELINE_TOKEN_SHA256 ?? null,
      limitsOverride: env.CIDX_LIMITS ?? null,
      fanoutMin: env.CIDX_FANOUT_MIN_READS ? Number(env.CIDX_FANOUT_MIN_READS) : undefined,
      studyLimitRelaxUntil: env.STUDY_LIMIT_RELAX_UNTIL ?? null,
      studyLimitRelax: env.STUDY_LIMIT_RELAX ?? null,
    };
    return CIDX_PATHS.has(new URL(request.url).pathname) ? handleCidx(request, deps) : meteredGet(request, deps);
  },
} satisfies ExportedHandler<Env>;
