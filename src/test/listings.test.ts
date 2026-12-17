// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SERVER_INFO } from "../../functions/mcp";
import { listingProof } from "../../functions/_shared/listing-verify";

/** docs/listings/: the directory entries must match what the server says about itself. */
const server = JSON.parse(readFileSync("docs/listings/server.json", "utf8")) as {
  name: string; description: string; version: string; websiteUrl: string;
  remotes: { type: string; url: string }[]; icons: { src: string }[];
};
const plugin = JSON.parse(readFileSync("docs/listings/chatgpt/plugin.json", "utf8")) as Record<string, unknown> & {
  defaultPrompt: string[]; keywords: string[];
};

describe("docs/listings", () => {
  it("server.json carries the server's version, a registry-sized description and both endpoints", () => {
    expect(server.version).toBe(SERVER_INFO.version);
    expect(server.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(server.description.length).toBeGreaterThan(0);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.remotes).toEqual([
      { type: "streamable-http", url: "https://singlet.bio/mcp" },
      { type: "streamable-http", url: "https://singlet.bio/mcp/public" },
    ]);
    expect(server.icons.map((i) => i.src)).toEqual(SERVER_INFO.icons.map((i) => i.src));
  });

  it("the ChatGPT package fits the form's limits", () => {
    expect(String(plugin.name)).toMatch(/^[a-z0-9-]{1,64}$/);
    expect(String(plugin.displayName).length).toBeLessThanOrEqual(30);
    expect(String(plugin.shortDescription).length).toBeLessThanOrEqual(30);
    expect(String(plugin.longDescription).length).toBeLessThanOrEqual(4000);
    expect(String(plugin.developerName).length).toBeLessThanOrEqual(80);
    expect(plugin.defaultPrompt.length).toBeLessThanOrEqual(3);
    for (const p of plugin.defaultPrompt) expect(p.length).toBeLessThanOrEqual(128);
    expect(plugin.keywords.length).toBeLessThanOrEqual(25);
    for (const k of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) expect(String(plugin[k])).toMatch(/^https:\/\//);
    expect(String(plugin.displayName)).not.toMatch(/mcp|plugin/i);
  });

  it("serves a domain proof only once its variable is set", async () => {
    const get = (path: string, env: Record<string, string> = {}, method = "GET") => listingProof(new Request(`https://singlet.bio${path}`, { method }), env);
    expect(get("/.well-known/oauth-authorization-server")).toBeNull();
    expect(get("/.well-known/mcp-registry-auth")!.status).toBe(404);
    const ok = get("/.well-known/mcp-registry-auth", { MCP_REGISTRY_AUTH: " v=MCPv1; k=ed25519; p=abc= " })!;
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toMatch(/^text\/plain/);
    expect(await ok.text()).toBe("v=MCPv1; k=ed25519; p=abc=");
    expect(await get("/.well-known/openai-apps-challenge", { OPENAI_APPS_CHALLENGE: "tok123" })!.text()).toBe("tok123");
    expect(get("/.well-known/openai-apps-challenge", { OPENAI_APPS_CHALLENGE: "a\nb" })!.status).toBe(404);
    expect(get("/.well-known/mcp-registry-auth", { MCP_REGISTRY_AUTH: "x" }, "POST")!.status).toBe(405);
  });
});
