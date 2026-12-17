// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const nlSearch = vi.hoisted(() => vi.fn(async () => ({ ok: false as const, status: 503, error: "stub", message: "stubbed search" })));
vi.mock("../../functions/_shared/nl-search-core", async (orig) => ({ ...(await orig<typeof import("../../functions/_shared/nl-search-core")>()), nlSearch }));

import { onRequestPost as mcpPost } from "../../functions/mcp";
import { onRequestGet as publicGet, onRequestPost as publicPost } from "../../functions/mcp/public";
import { createTestD1 } from "./helpers/d1-sqlite";

const SCHEMA = ["010_accounts.sql", "011_product.sql", "012_ai_budget.sql"].map((f) => readFileSync(`schema/${f}`, "utf8")).join("\n");

function setup(extra: Record<string, unknown> = {}) {
  return { DB: createTestD1(SCHEMA), ...extra };
}

function post(handler: typeof mcpPost, path: string, body: unknown, env: unknown, headers: Record<string, string> = {}) {
  const request = new Request(`https://singlet.bio${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", ...headers },
    body: JSON.stringify(body),
  });
  return handler({ request, env, waitUntil: () => undefined, params: {}, data: {}, next: async () => new Response(), functionPath: path } as never);
}
const pub = (body: unknown, env: unknown, headers: Record<string, string> = {}) => post(publicPost, "/mcp/public", body, env, headers);
const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const call = (name: string, args: Record<string, unknown> = {}, id = 1) => rpc("tools/call", { name, arguments: args }, id);

type Tool = { name: string; inputSchema: unknown; description: string };

beforeEach(() => {
  nlSearch.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("/mcp/public, the older address", () => {
  it("asks for an account with the same 401 challenge as /mcp", async () => {
    const env = setup();
    for (const body of [rpc("initialize", { protocolVersion: "2025-06-18" }), call("search_datasets", { query: "microglia" }), rpc("resources/read", { uri: "singlet://stats" }), [rpc("ping"), call("get_atlas_stats")]]) {
      const res = await pub(body, env);
      const same = await post(mcpPost, "/mcp", body, env);
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toMatch(/resource_metadata=/);
      expect(res.headers.get("WWW-Authenticate")).toBe(same.headers.get("WWW-Authenticate"));
      expect(await res.json()).toEqual(await same.json());
    }
    expect(nlSearch).not.toHaveBeenCalled();
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM mcp_usage`).first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it("lists the tools and answers ping without one, so directories can index it", async () => {
    const env = setup();
    const full = ((await (await post(mcpPost, "/mcp", rpc("tools/list"), env)).json()) as { result: { tools: Tool[] } }).result.tools;
    const res = await pub(rpc("tools/list"), env);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { result: { tools: Tool[] } }).result.tools).toEqual(full);
    expect((await pub(rpc("ping"), env)).status).toBe(200);
  });

  it("refuses a wrong key", async () => {
    const res = await pub(rpc("tools/list"), setup(), { Authorization: "Bearer sk_live_" + "b".repeat(32) });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toMatch(/invalid_token/);
  });

  it("describes itself on GET", async () => {
    const res = await publicGet({ request: new Request("https://singlet.bio/mcp/public"), env: setup() } as never);
    const body = (await res.json()) as { endpoint: string; access: string; tools: string[] };
    expect(body.endpoint).toBe("https://singlet.bio/mcp/public");
    expect(body.access).toMatch(/^free account/);
    expect(body.tools).toContain("search_datasets");
  });
});

describe("/mcp", () => {
  it("still answers initialize without a credential with 401, so connectors start sign-in", async () => {
    const res = await post(mcpPost, "/mcp", rpc("initialize", { protocolVersion: "2025-06-18" }), setup());
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toMatch(/resource_metadata=/);
  });

  it("names the account and the one monthly allowance in its instructions", async () => {
    const { instructions } = await import("../../functions/mcp");
    const text = instructions(true, false);
    expect(text).toMatch(/search_datasets reads questions with the built-in vocabulary \(no model\); interpret:"ai" asks the server's model and uses more of the month's allowance/);
    expect(text).not.toMatch(/legacy \.singlet|singlet-v2/);
  });
});
