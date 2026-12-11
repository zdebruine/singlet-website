/**
 * The per-call log of MCP tool calls (schema/045_mcp_calls.sql) and the queries behind the admin dashboard
 * (GET /api/admin/mcp-calls, /admin/mcp).
 *
 * functions/mcp.ts calls logMcpCall once per tools/call. The insert runs in waitUntil, after the response, and every
 * failure (a missing table included) is swallowed: logging never slows or breaks a call. Rows older than
 * MCP_CALLS_KEEP_DAYS are deleted by pruneToolCalls (_shared/spend.ts).
 */

/** Arguments are stored as JSON cut to this many characters. */
export const ARGS_MAX = 2000;
/** How long a logged call is kept (Privacy, section 6). */
export const MCP_CALLS_KEEP_DAYS = 365;

export interface McpCallRecord {
  at: number;
  subject: string;
  userId: string | null;
  endpoint: "mcp" | "public";
  /** OAuth client id, resolved to oauth_clients.client_name when the row is written. */
  clientId: string | null;
  userAgent: string | null;
  method: string;
  tool: string;
  args: unknown;
  ok: boolean;
  error: string | null;
  ms: number;
  /** The JSON-RPC result; its length is measured after the response is sent. */
  result: unknown;
  session: string | null;
}

/** Arguments as JSON, cut to ARGS_MAX characters (a cut value ends in "…" and no longer parses). */
export function argsJson(args: unknown): string | null {
  if (args === undefined || args === null) return null;
  let s: string;
  try {
    s = JSON.stringify(args);
  } catch {
    return null;
  }
  return s.length > ARGS_MAX ? s.slice(0, ARGS_MAX) + "…" : s;
}

/** The first product token of a user agent ("claude-code/1.2 (cli)" → "claude-code"). */
export function uaProduct(ua: string | null | undefined): string | null {
  const t = (ua ?? "").trim().split(/[\s/(]/)[0];
  return t ? t.slice(0, 60) : null;
}

// OAuth client names change only on re-registration: remember them per isolate.
const clientNames = new Map<string, string | null>();

async function clientName(db: D1Database, clientId: string | null, ua: string | null): Promise<string | null> {
  if (clientId) {
    if (!clientNames.has(clientId)) {
      const row = await db
        .prepare(`SELECT client_name FROM oauth_clients WHERE client_id = ?1`)
        .bind(clientId)
        .first<{ client_name: string | null }>()
        .catch(() => null);
      if (clientNames.size > 500) clientNames.clear();
      clientNames.set(clientId, row?.client_name?.trim().slice(0, 80) || null);
    }
    const name = clientNames.get(clientId);
    if (name) return name;
  }
  return uaProduct(ua);
}

function resultLength(result: unknown): number | null {
  if (result === undefined) return null;
  try {
    return JSON.stringify(result).length;
  } catch {
    return null;
  }
}

export async function writeMcpCall(db: D1Database, rec: McpCallRecord): Promise<void> {
  try {
    const client = await clientName(db, rec.clientId, rec.userAgent);
    await db
      .prepare(
        `INSERT INTO mcp_calls (at, subject, user_id, endpoint, client, method, tool, args, ok, error, ms, result_bytes, session)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
      )
      .bind(
        new Date(rec.at).toISOString(),
        rec.subject,
        rec.userId,
        rec.endpoint,
        client,
        rec.method,
        rec.tool.slice(0, 80),
        argsJson(rec.args),
        rec.ok ? 1 : 0,
        rec.error ? rec.error.slice(0, 200) : null,
        Math.max(0, Math.round(rec.ms)),
        resultLength(rec.result),
        rec.session ? rec.session.slice(0, 120) : null
      )
      .run();
  } catch (e) {
    console.warn("[mcp] call not logged:", String(e));
  }
}

/** Schedules the row after the response. Never throws. */
export function logMcpCall(db: D1Database, waitUntil: (p: Promise<unknown>) => void, rec: McpCallRecord): void {
  try {
    waitUntil(writeMcpCall(db, rec));
  } catch {
    /* logging must never break a call */
  }
}

export async function pruneMcpCalls(db: D1Database, now: number = Date.now()): Promise<void> {
  const cutoff = new Date(now - MCP_CALLS_KEEP_DAYS * 86_400_000).toISOString();
  await db
    .prepare(`DELETE FROM mcp_calls WHERE at < ?1`)
    .bind(cutoff)
    .run()
    .catch((e) => console.warn("[mcp] call log not pruned:", String(e)));
}

// ── Admin queries ───────────────────────────────────────────────────────────

export const CALL_RANGES = [1, 7, 30, 90, 365] as const;

export interface CallFilter {
  days: number;
  user?: string;
  tool?: string;
  client?: string;
  ok?: 0 | 1;
  endpoint?: "mcp" | "public";
  q?: string;
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Parses the query string; a string error names the bad parameter. */
export function parseCallFilter(params: URLSearchParams): CallFilter | string {
  const days = Number(params.get("days") ?? 7);
  if (!(CALL_RANGES as readonly number[]).includes(days)) return `days must be one of ${CALL_RANGES.join(", ")}.`;
  const f: CallFilter = { days };
  const str = (k: string) => {
    const v = (params.get(k) ?? "").trim();
    return v ? v.slice(0, 200) : undefined;
  };
  f.user = str("user");
  f.tool = str("tool");
  f.client = str("client");
  f.q = str("q");
  const ok = params.get("ok");
  if (ok === "0" || ok === "1") f.ok = Number(ok) as 0 | 1;
  const ep = params.get("endpoint");
  if (ep === "mcp" || ep === "public") f.endpoint = ep;
  return f;
}

/** The WHERE clause over `mcp_calls c` and its bound values (at most 9). Starts with the at range, so the at index is used. */
export function callWhere(f: CallFilter, now: number = Date.now()): { where: string; binds: (string | number)[] } {
  const clauses = ["c.at >= ?"];
  const binds: (string | number)[] = [new Date(now - f.days * 86_400_000).toISOString()];
  if (f.user) {
    const pat = `%${likeEscape(f.user)}%`;
    clauses.push(`(c.user_id = ? OR c.subject = ? OR c.user_id IN (SELECT id FROM users WHERE email LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\'))`);
    binds.push(f.user, f.user, pat, pat);
  }
  if (f.tool) {
    clauses.push(`c.tool = ?`);
    binds.push(f.tool);
  }
  if (f.client) {
    clauses.push(`c.client = ?`);
    binds.push(f.client);
  }
  if (f.ok !== undefined) {
    clauses.push(`c.ok = ?`);
    binds.push(f.ok);
  }
  if (f.endpoint) {
    clauses.push(`c.endpoint = ?`);
    binds.push(f.endpoint);
  }
  if (f.q) {
    clauses.push(`c.args LIKE ? ESCAPE '\\'`);
    binds.push(`%${likeEscape(f.q)}%`);
  }
  return { where: clauses.join(" AND "), binds };
}

export const ROW_COLUMNS = `c.id, c.at, c.subject, c.user_id, u.email, u.display_name, c.endpoint, c.client, c.tool, c.args, c.ok, c.error, c.ms, c.result_bytes, c.session`;

export function rowsQuery(where: string): string {
  return `SELECT ${ROW_COLUMNS} FROM mcp_calls c LEFT JOIN users u ON u.id = c.user_id WHERE ${where} ORDER BY c.at DESC, c.id DESC LIMIT ? OFFSET ?`;
}

/** The summary queries, each over the same WHERE. Within-session sequences: consecutive calls by one session (or subject) at most 30 minutes apart. */
export function summaryQueries(where: string): Record<string, string> {
  return {
    totals: `SELECT COUNT(*) AS calls, COALESCE(SUM(1 - c.ok), 0) AS errors, COUNT(DISTINCT c.subject) AS subjects, COUNT(DISTINCT c.user_id) AS users,
               COUNT(DISTINCT c.tool) AS tools, COUNT(DISTINCT c.client) AS clients, COALESCE(SUM(c.endpoint = 'public'), 0) AS public_calls
             FROM mcp_calls c WHERE ${where}`,
    per_day: `SELECT substr(c.at, 1, 10) AS day, COUNT(*) AS calls, COALESCE(SUM(1 - c.ok), 0) AS errors, COUNT(DISTINCT c.subject) AS subjects
              FROM mcp_calls c WHERE ${where} GROUP BY 1 ORDER BY 1`,
    per_tool: `WITH f AS (SELECT c.tool, c.ms, c.ok, c.subject FROM mcp_calls c WHERE ${where}),
                    r AS (SELECT tool, ms, ROW_NUMBER() OVER (PARTITION BY tool ORDER BY ms) AS rn, COUNT(*) OVER (PARTITION BY tool) AS cnt FROM f)
               SELECT a.tool, a.calls, a.errors, a.subjects, m.ms AS p50_ms
               FROM (SELECT tool, COUNT(*) AS calls, COALESCE(SUM(1 - ok), 0) AS errors, COUNT(DISTINCT subject) AS subjects FROM f GROUP BY tool) a
               LEFT JOIN r m ON m.tool = a.tool AND m.rn = (m.cnt + 1) / 2
               ORDER BY a.calls DESC`,
    top_users: `SELECT c.subject, MAX(c.user_id) AS user_id, MAX(u.email) AS email, MAX(u.display_name) AS display_name, COUNT(*) AS calls,
                  COUNT(DISTINCT c.tool) AS tools, COUNT(DISTINCT substr(c.at, 1, 10)) AS days_active, MIN(c.at) AS first_at, MAX(c.at) AS last_at,
                  COALESCE(SUM(1 - c.ok), 0) AS errors
                FROM mcp_calls c LEFT JOIN users u ON u.id = c.user_id WHERE ${where}
                GROUP BY c.subject ORDER BY calls DESC LIMIT 50`,
    per_client: `SELECT COALESCE(c.client, '') AS client, COUNT(*) AS calls, COUNT(DISTINCT c.subject) AS subjects, COALESCE(SUM(1 - c.ok), 0) AS errors
                 FROM mcp_calls c WHERE ${where} GROUP BY 1 ORDER BY calls DESC LIMIT 50`,
    repeat: `SELECT COUNT(*) AS subjects, COALESCE(SUM(days >= 2), 0) AS two_plus_days, COALESCE(SUM(days >= 5), 0) AS five_plus_days,
               COALESCE(SUM(signed_in AND days >= 2), 0) AS signed_in_two_plus_days
             FROM (SELECT c.subject, MAX(c.user_id IS NOT NULL) AS signed_in, COUNT(DISTINCT substr(c.at, 1, 10)) AS days
                   FROM mcp_calls c WHERE ${where} GROUP BY c.subject)`,
    sequences: `SELECT prev AS from_tool, tool AS to_tool, COUNT(*) AS n, COUNT(DISTINCT grp) AS subjects FROM (
                  SELECT c.tool, COALESCE(c.session, c.subject) AS grp, c.at,
                    LAG(c.tool) OVER (PARTITION BY COALESCE(c.session, c.subject) ORDER BY c.at, c.id) AS prev,
                    LAG(c.at) OVER (PARTITION BY COALESCE(c.session, c.subject) ORDER BY c.at, c.id) AS prev_at
                  FROM mcp_calls c WHERE ${where})
                WHERE prev IS NOT NULL AND julianday(at) - julianday(prev_at) <= 30.0 / 1440
                GROUP BY 1, 2 ORDER BY n DESC LIMIT 25`,
  };
}

export const CSV_COLUMNS = ["id", "at", "subject", "user_id", "email", "display_name", "endpoint", "client", "tool", "args", "ok", "error", "ms", "result_bytes", "session"];

export function toCsv(rows: Record<string, unknown>[]): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    let s = String(v);
    if (typeof v === "string" && /^[=+@\t]/.test(s)) s = `'${s}`; // a spreadsheet would read these as formulas
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [CSV_COLUMNS.join(","), ...rows.map((r) => CSV_COLUMNS.map((k) => cell(r[k])).join(","))].join("\r\n") + "\r\n";
}
