/**
 * Everything a Pages Function can find on `context.env`.
 *
 * Bindings (wrangler.toml): DB (D1 singlet-catalog), USER_DATA (R2, private
 * uploads), HPC_DASHBOARD (R2, HPC dashboard snapshots), AI (Workers AI / AI
 * Gateway).
 *
 * Plain vars live in wrangler.toml [vars]; secrets are set in the Cloudflare
 * dashboard (Pages → singlet → Settings → Variables and Secrets) for both
 * Production and Preview. Every secret is optional: a missing one turns the
 * feature it powers off cleanly instead of failing the request.
 */
export interface AppEnv {
  DB: D1Database;
  USER_DATA?: R2Bucket;
  /** HPC dashboard JSON (POST /api/ingest/hpc, GET /api/hpc/<path>). */
  HPC_DASHBOARD?: R2Bucket;
  AI?: Ai;
  ENVIRONMENT?: string;
  /** Release channel: "beta" on beta.singlet.bio; unset on singlet.bio (functions/_shared/channel.ts). */
  CHANNEL?: string;

  // ── Sign-in (OAuth apps) ────────────────────────────────────────────────
  /** Public client id of the GitHub OAuth app (wrangler.toml var). */
  GITHUB_CLIENT_ID?: string;
  /** Secret. */
  GITHUB_CLIENT_SECRET?: string;
  /** Public client id of the Google OAuth client (var or secret). */
  GOOGLE_CLIENT_ID?: string;
  /** Secret. */
  GOOGLE_CLIENT_SECRET?: string;

  // ── AI search / explanations ────────────────────────────────────────────
  /** Model for query interpretation and explanations. Workers AI ids start "@cf/"; "anthropic/…" etc. route through AI Gateway unified billing. */
  AI_MODEL?: string;
  /** AI Gateway id for logs/caching/rate limits ("default" is created automatically). Empty string disables the gateway. */
  AI_GATEWAY_ID?: string;
  /** Secret, optional: call the Anthropic Messages API directly instead of the AI binding. */
  ANTHROPIC_API_KEY?: string;
  /** Anthropic model id used with ANTHROPIC_API_KEY. */
  ANTHROPIC_MODEL?: string;
  /** Workspace: base URL of the connector relay (singlet connect) that carries jobs to a user's own machine. */
  RELAY_URL?: string;
  /** Secret: the relay's site credential. The relay knows one site account; this site binds each target to a user in D1. */
  RELAY_TOKEN?: string;

  /** Daily budget overrides (integers). */
  AI_LIMIT_SEARCH_ANON?: string;
  AI_LIMIT_SEARCH_USER?: string;
  AI_LIMIT_EXPLAIN_ANON?: string;
  AI_LIMIT_EXPLAIN_USER?: string;

  /** Monthly AI allowance per signed-in account, in dollars at list price (default 1). Shown to users only as tokens. */
  AI_MONTHLY_CAP_USD?: string;
  /** Monthly allowance for the anonymous browser sandbox, per visitor (default 0.02). */
  AI_ANON_MONTHLY_CAP_USD?: string;
  /** Monthly ceiling across all users, the circuit breaker (default 50). */
  AI_GLOBAL_MONTHLY_CAP_USD?: string;
  /** Monthly ceiling for all anonymous visitors together (default 10). */
  AI_ANON_POOL_CAP_USD?: string;
  /** Override list prices (dollars per million tokens) for a model the price table does not know. */
  AI_PRICE_IN_USD_PER_M?: string;
  AI_PRICE_OUT_USD_PER_M?: string;
  /** MCP calls per minute per API key (default 60). */
  MCP_RATE_PER_MIN?: string;
  /** /mcp/public: calls an hour per salted network-address hash (default 60). */
  MCP_PUBLIC_RATE_PER_HOUR?: string;
  /** /mcp/public: calls a day for all addresses together (default 5000). */
  MCP_PUBLIC_DAILY_CAP?: string;
  /** "1" shortens MCP result texts and makes `verbose` meaningful (the response diet, off by default; see _shared/mcp-core.ts). */
  MCP_DIET?: string;
  /** "1" lists find_cells, slice_cells and resolve_features in tools/list before any study is served from s1. */
  S1_TOOLS?: string;
  /** DUAL: old name of S1_TOOLS. */
  V2_TOOLS?: string;
  /** Origin that serves the sample objects (default https://data.singlet.bio); set only if the data Worker runs on another hostname. */
  S1_ORIGIN?: string;
  /** DUAL: old name of S1_ORIGIN. */
  V2_ORIGIN?: string;
  /**
   * The data Worker's CIDX_INTERNAL_SECRET (Pages secret, optional). With it, cell exports opened through the site are counted against
   * the downloader (their address, or their account for an MCP call) instead of against the site's own address.
   */
  CIDX_INTERNAL_SECRET?: string;

  /** Secret salt for hashing anonymous visitors' addresses (default: a public constant). */
  ANON_IP_SALT?: string;

  // ── Website analytics (_shared/web-analytics.ts) ────────────────────────
  /** Analytics Engine dataset `singlet_web`: page beacons from POST /api/v. */
  WEB_ANALYTICS?: AnalyticsEngineDataset;
  /** Comma-separated account ids that may open /admin/analytics (wrangler.toml var). */
  ANALYTICS_ADMINS?: string;
  /** Cloudflare account id for the Analytics Engine SQL API (wrangler.toml var). */
  CF_ACCOUNT_ID?: string;
  /** Secret: API token with Account Analytics: Read, for reading the reports back. */
  CF_ANALYTICS_TOKEN?: string;

  // ── Ingest ──────────────────────────────────────────────────────────────
  /** sha256 hex of the HPC ingest token. */
  INGEST_TOKEN_SHA256?: string;
}

/** Waits on background work without blocking the response. */
export type WaitUntil = (p: Promise<unknown>) => void;
