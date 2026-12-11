/**
 * GET /api/admin/mcp-calls — the MCP tool-call log (mcp_calls, schema/045) for the /admin/mcp page.
 *
 * Site admins only (ANALYTICS_ADMINS, the same list as /api/admin/analytics).
 *   days=1|7|30|90|365 (default 7), user (account id or email / name substring), tool, client, ok=0|1, endpoint=mcp|public,
 *   q (text in the arguments), limit (default 100, at most 500), offset.
 *   summary=0 skips the aggregates (paging the log); format=csv returns the filtered rows (up to 10,000) as CSV.
 */
import type { AppEnv } from "../../_shared/env";
import { requireUser } from "../../_shared/identity";
import { callWhere, parseCallFilter, rowsQuery, summaryQueries, toCsv } from "../../_shared/mcp-calls";
import { isAnalyticsAdmin } from "./analytics";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

const CSV_MAX = 10_000;

export const onRequest: PagesFunction<AppEnv> = async ({ request, env, waitUntil }) => {
  if (request.method !== "GET") return json({ error: "method_not_allowed", message: "GET only." }, 405);
  const who = await requireUser(request, env, waitUntil, "Sign in to see MCP calls.");
  if (!who.ok) return who.response;
  if (!isAnalyticsAdmin(who.identity.userId, env.ANALYTICS_ADMINS)) return json({ error: "forbidden", message: "The MCP call log is for site admins." }, 403);

  const url = new URL(request.url);
  const filter = parseCallFilter(url.searchParams);
  if (typeof filter === "string") return json({ error: "invalid_filter", message: filter }, 400);
  const { where, binds } = callWhere(filter);
  const db = env.DB;

  try {
    if (url.searchParams.get("format") === "csv") {
      const { results } = await db.prepare(rowsQuery(where)).bind(...binds, CSV_MAX, 0).all<Record<string, unknown>>();
      const name = `mcp-calls-${new Date().toISOString().slice(0, 10)}-${filter.days}d.csv`;
      return new Response(toCsv(results ?? []), {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
      });
    }

    const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "", 10) || 100));
    const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") ?? "", 10) || 0);
    const withSummary = url.searchParams.get("summary") !== "0";
    const queries = withSummary ? summaryQueries(where) : { totals: summaryQueries(where).totals };
    const names = Object.keys(queries);
    // Read-only and independent: run side by side rather than as one batch.
    const out = await Promise.all([
      db.prepare(rowsQuery(where)).bind(...binds, limit, offset).all<Record<string, unknown>>(),
      ...names.map((k) => db.prepare(queries[k as keyof typeof queries]).bind(...binds).all<Record<string, unknown>>()),
    ]);
    const [rows, ...rest] = out.map((r) => r.results ?? []);
    const summary: Record<string, unknown> = {};
    names.forEach((k, i) => (summary[k] = rest[i]));
    const total = Number((summary.totals as { calls?: number }[])[0]?.calls ?? 0);
    const totals = (summary.totals as unknown[])[0] ?? null;
    return json({
      filter,
      generated_at: new Date().toISOString(),
      total,
      limit,
      offset,
      rows,
      summary: withSummary ? { ...summary, totals, repeat: (summary.repeat as unknown[])[0] ?? null } : { totals },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("admin/mcp-calls:", message);
    if (/no such table/i.test(message)) return json({ error: "not_configured", message: "The mcp_calls table is missing: apply schema/045_mcp_calls.sql." }, 503);
    return json({ error: "query_failed", message: "The call log could not be read." }, 503);
  }
};
