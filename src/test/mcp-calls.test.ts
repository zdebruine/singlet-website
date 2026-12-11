// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { onRequestPost as mcpPost } from "../../functions/mcp";
import { onRequestPost as publicPost } from "../../functions/mcp/public";
import { onRequest as adminCalls } from "../../functions/api/admin/mcp-calls";
import { sha256Hex } from "../../functions/_shared/hash";
import { forgetKeyMemo } from "../../functions/_shared/identity";
import { argsJson, ARGS_MAX, pruneMcpCalls, toCsv, uaProduct } from "../../functions/_shared/mcp-calls";
import { createTestD1 } from "./helpers/d1-sqlite";

const BASE = ["010_accounts.sql", "012_ai_budget.sql", "034_mcp_oauth.sql"].map((f) => readFileSync(`schema/${f}`, "utf8")).join("\n");
const CALLS = readFileSync("schema/045_mcp_calls.sql", "utf8");
const KEY = "sk_live_" + "a".repeat(32);
const ADMIN_KEY = "sk_live_" + "b".repeat(32);

async function setup(withLog = true) {
  const db = createTestD1(BASE + (withLog ? "\n" + CALLS : ""));
  await db.exec(`INSERT INTO users (id, email, display_name) VALUES ('u1', 'ada@example.org', 'Ada'), ('admin', 'boss@example.org', 'Boss')`);
  await db.prepare(`INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash) VALUES ('k1', 'u1', 't', 'sk_live_aaaa', ?1)`).bind(await sha256Hex(KEY)).run();
  await db.prepare(`INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash) VALUES ('k2', 'admin', 't', 'sk_live_bbbb', ?1)`).bind(await sha256Hex(ADMIN_KEY)).run();
  return { DB: db, ANALYTICS_ADMINS: "admin" };
}

/** Runs a handler and waits for everything it handed to waitUntil (the log insert). */
async function run(handler: unknown, request: Request, env: unknown): Promise<Response> {
  const pending: Promise<unknown>[] = [];
  const res = await (handler as (c: unknown) => Promise<Response>)({
    request,
    env,
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    params: {},
    data: {},
    next: async () => new Response(),
    functionPath: new URL(request.url).pathname,
  });
  await Promise.all(pending);
  return res;
}

const rpc = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://singlet.bio${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", "User-Agent": "claude-code/2.1 (cli)", ...headers },
    body: JSON.stringify(body),
  });
const call = (name: string, args: Record<string, unknown> = {}, id = 1) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const get = (query: string, key?: string) => new Request(`https://singlet.bio/api/admin/mcp-calls?${query}`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });

beforeEach(() => {
  forgetKeyMemo();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("mcp_calls log", () => {
  it("writes one row per tools/call, linked to the account, and none for tools/list or ping", async () => {
    const env = await setup();
    const res = await run(mcpPost, rpc("/mcp", call("get_atlas_stats", { verbose: true }), { Authorization: `Bearer ${KEY}` }), env);
    expect(res.status).toBe(200);
    await run(mcpPost, rpc("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" }, { Authorization: `Bearer ${KEY}` }), env);
    await run(mcpPost, rpc("/mcp", { jsonrpc: "2.0", id: 3, method: "ping" }, { Authorization: `Bearer ${KEY}` }), env);
    const rows = (await env.DB.prepare(`SELECT * FROM mcp_calls`).all<Record<string, unknown>>()).results;
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r).toMatchObject({ subject: "user:u1", user_id: "u1", endpoint: "mcp", client: "claude-code", method: "tools/call", tool: "get_atlas_stats", args: '{"verbose":true}' });
    expect(typeof r.ms).toBe("number");
    expect(Number(r.result_bytes)).toBeGreaterThan(0);
    expect(String(r.at)).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("logs public calls under the address hash with no account", async () => {
    const env = await setup();
    await run(publicPost, rpc("/mcp/public", call("save_cohort", { name: "x" })), env);
    const r = await env.DB.prepare(`SELECT subject, user_id, endpoint, ok, error FROM mcp_calls`).first<Record<string, unknown>>();
    expect(r?.subject).toMatch(/^anon:/);
    expect(r).toMatchObject({ user_id: null, endpoint: "public", ok: 0 });
    expect(String(r?.error)).toMatch(/^sign_in_required: /);
  });

  it("names the OAuth client when the call came through one", async () => {
    const env = await setup();
    await env.DB.exec(`INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES ('scl_1', 'Claude', '[]')`);
    const { writeMcpCall } = await import("../../functions/_shared/mcp-calls");
    await writeMcpCall(env.DB, {
      at: Date.now(), subject: "user:u1", userId: "u1", endpoint: "mcp", clientId: "scl_1", userAgent: "python-httpx/0.27",
      method: "tools/call", tool: "get_study", args: { gse_id: "GSE138867" }, ok: true, error: null, ms: 12, result: { a: 1 }, session: null,
    });
    expect((await env.DB.prepare(`SELECT client FROM mcp_calls`).first<{ client: string }>())?.client).toBe("Claude");
  });

  it("answers the call as usual when the table is missing", async () => {
    const env = await setup(false);
    const res = await run(mcpPost, rpc("/mcp", call("get_atlas_stats"), { Authorization: `Bearer ${KEY}` }), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result?: unknown; error?: unknown };
    expect(body.result).toBeDefined();
    expect(body.error).toBeUndefined();
    await expect(pruneMcpCalls(env.DB)).resolves.toBeUndefined();
  });

  it("cuts long arguments, reads the user-agent product and quotes CSV", () => {
    const long = argsJson({ q: "x".repeat(5000) })!;
    expect(long.length).toBe(ARGS_MAX + 1);
    expect(long.endsWith("…")).toBe(true);
    expect(uaProduct("Cursor/1.0 (darwin)")).toBe("Cursor");
    expect(uaProduct(null)).toBeNull();
    const csv = toCsv([{ id: 1, args: '{"a":"b,c"}', email: "=cmd()" }]);
    expect(csv.split("\r\n")[1]).toBe(`1,,,,'=cmd(),,,,,"{""a"":""b,c""}",,,,,`);
  });

  it("drops rows older than a year", async () => {
    const env = await setup();
    const now = Date.parse("2026-12-01T00:00:00Z");
    for (const at of ["2025-11-30T00:00:00Z", "2025-12-02T00:00:00Z"]) {
      await env.DB.prepare(`INSERT INTO mcp_calls (at, subject, endpoint, method, tool, ok) VALUES (?1, 'user:u1', 'mcp', 'tools/call', 'get_study', 1)`).bind(at).run();
    }
    await pruneMcpCalls(env.DB, now);
    const rows = (await env.DB.prepare(`SELECT at FROM mcp_calls`).all<{ at: string }>()).results;
    expect(rows.map((r) => r.at)).toEqual(["2025-12-02T00:00:00Z"]);
  });
});

describe("GET /api/admin/mcp-calls", () => {
  it("asks anonymous callers to sign in and refuses non-admins", async () => {
    const env = await setup();
    expect((await run(adminCalls, get("days=7"), env)).status).toBe(401);
    const res = await run(adminCalls, get("days=7", KEY), env);
    expect(res.status).toBe(403);
  });

  it("returns rows, user details and summaries to an admin, and filters them", async () => {
    const env = await setup();
    const auth = { Authorization: `Bearer ${KEY}` };
    await run(mcpPost, rpc("/mcp", call("get_atlas_stats", {}, 1), auth), env);
    await run(mcpPost, rpc("/mcp", call("search_datasets", { query: "microglia" }, 2), auth), env);
    await run(publicPost, rpc("/mcp/public", call("save_cohort", { name: "x" })), env);

    const res = await run(adminCalls, get("days=7", ADMIN_KEY), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      total: number;
      rows: { email: string | null; tool: string }[];
      summary: { totals: { calls: number; users: number }; per_tool: { tool: string; calls: number; p50_ms: number }[]; top_users: { email: string | null; calls: number }[]; sequences: { from_tool: string; to_tool: string }[]; per_day: unknown[]; repeat: { subjects: number } };
    };
    expect(body.total).toBe(3);
    expect(body.rows.map((r) => r.tool)).toEqual(["save_cohort", "search_datasets", "get_atlas_stats"]);
    expect(body.rows[1].email).toBe("ada@example.org");
    expect(body.summary.totals).toMatchObject({ calls: 3, users: 1 });
    expect(body.summary.per_tool).toHaveLength(3);
    expect(typeof body.summary.per_tool[0].p50_ms).toBe("number");
    expect(body.summary.top_users[0]).toMatchObject({ email: "ada@example.org", calls: 2 });
    expect(body.summary.sequences).toEqual([expect.objectContaining({ from_tool: "get_atlas_stats", to_tool: "search_datasets", n: 1 })]);
    expect(body.summary.per_day).toHaveLength(1);
    expect(body.summary.repeat.subjects).toBe(2);

    const byUser = (await (await run(adminCalls, get("days=30&user=ada@", ADMIN_KEY), env)).json()) as { total: number };
    expect(byUser.total).toBe(2);
    const byText = (await (await run(adminCalls, get("days=30&q=microglia", ADMIN_KEY), env)).json()) as { rows: { tool: string }[] };
    expect(byText.rows.map((r) => r.tool)).toEqual(["search_datasets"]);
    // This test database has no catalog, so the two catalog tools answer with tool errors too.
    const errors = (await (await run(adminCalls, get("days=30&ok=0&endpoint=public", ADMIN_KEY), env)).json()) as { rows: { tool: string; ok: number }[] };
    expect(errors.rows.map((r) => [r.tool, r.ok])).toEqual([["save_cohort", 0]]);

    const csv = await run(adminCalls, get("days=7&format=csv&tool=get_atlas_stats", ADMIN_KEY), env);
    expect(csv.headers.get("Content-Type")).toMatch(/text\/csv/);
    const lines = (await csv.text()).trim().split("\r\n");
    expect(lines[0]).toMatch(/^id,at,subject,user_id,email/);
    expect(lines).toHaveLength(2);

    expect((await run(adminCalls, get("days=5", ADMIN_KEY), env)).status).toBe(400);
  });

  it("says the table is missing instead of failing", async () => {
    const env = await setup(false);
    const res = await run(adminCalls, get("days=7", ADMIN_KEY), env);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toMatch(/045_mcp_calls/);
  });
});
