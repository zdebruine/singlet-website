// @vitest-environment node
/**
 * Connector parity (functions/_shared/mcp-parity.ts, docs/MCP-PARITY.md): every public page route in src/App.tsx and every route file
 * under functions/api is either served by an MCP tool or listed with the reason the connector does not offer it. Add a page or an API
 * route and this fails until the table says which tool covers it. Also: every tool the table names exists, no table entry names a route
 * that is gone, and every tool carries what the connector directories ask for (a title and explicit annotation booleans).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CAPABILITIES, EXEMPT } from "../../functions/_shared/mcp-parity";
import { ALL_TOOLS } from "../../functions/mcp";

function apiRoutes(dir = "functions/api"): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...apiRoutes(p));
    else if (name.endsWith(".ts")) out.push("/" + p.slice("functions/".length, -".ts".length).replace(/\\/g, "/"));
  }
  return out;
}

/** Routes whose element is a page, not a <Navigate>, an external redirect or the not-found page. */
function pageRoutes(): string[] {
  const app = readFileSync("src/App.tsx", "utf8");
  return [...app.matchAll(/<Route path="([^"]+)" element=\{<(\w+)/g)].filter((m) => m[1] !== "*" && m[2] !== "Navigate" && m[2] !== "ExternalRedirect").map((m) => m[1]);
}

const covered = new Map<string, string>();
for (const c of CAPABILITIES) for (const s of c.site) covered.set(s, c.id);
for (const e of EXEMPT) for (const s of e.site) covered.set(s, `exempt: ${e.reason}`);
const toolNames = new Set(ALL_TOOLS.map((t) => t.name));

describe("every public site capability has a connector tool", () => {
  it("every API route file is in the parity table", () => {
    const missing = apiRoutes().filter((r) => !covered.has(r));
    expect(missing, `API routes with no tool and no reason in functions/_shared/mcp-parity.ts: ${missing.join(", ")}`).toEqual([]);
  });

  it("every page route is in the parity table", () => {
    const missing = pageRoutes().filter((r) => !covered.has(r));
    expect(missing, `pages with no tool and no reason in functions/_shared/mcp-parity.ts: ${missing.join(", ")}`).toEqual([]);
  });

  it("every tool the table names is on the server, and every capability names one", () => {
    for (const c of CAPABILITIES) {
      expect(c.tools.length, c.id).toBeGreaterThan(0);
      for (const t of c.tools) expect(toolNames.has(t), `${c.id} names ${t}, which the server does not have`).toBe(true);
    }
  });

  it("names no route that is gone", () => {
    const real = new Set([...apiRoutes(), ...pageRoutes()]);
    const stale = [...covered.keys()].filter((s) => !real.has(s));
    expect(stale, "routes in the parity table that no longer exist").toEqual([]);
  });

  it("docs/MCP-PARITY.md lists every capability", () => {
    const doc = readFileSync("docs/MCP-PARITY.md", "utf8");
    for (const c of CAPABILITIES) {
      expect(doc, c.id).toContain(`| ${c.id} |`);
      for (const t of c.tools) expect(doc, `${c.id}: ${t}`).toContain(t);
    }
  });
});

describe("tool definitions meet the directories' rules", () => {
  it("each tool has a short snake_case name, a title, a description and every annotation set explicitly", () => {
    for (const t of ALL_TOOLS) {
      expect(t.name, t.name).toMatch(/^[a-z][a-z0-9_]{1,63}$/);
      expect(t.title, t.name).toBeTruthy();
      expect(t.description.length, t.name).toBeGreaterThan(20);
      const a = t.annotations as Record<string, unknown>;
      expect(a.title, t.name).toBeTruthy();
      for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) expect(typeof a[k], `${t.name}.${k}`).toBe("boolean");
      if (a.readOnlyHint) expect(a.destructiveHint, t.name).toBe(false);
    }
  });

  it("only save_cohort writes", () => {
    expect(ALL_TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(["save_cohort"]);
  });
});
