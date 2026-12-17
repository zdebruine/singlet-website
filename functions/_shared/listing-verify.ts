/**
 * Domain proofs that MCP directories fetch from the site (docs/listings/README.md). Each is a Pages variable the owner sets when a
 * directory issues it; until then the path answers 404, so no directory reads a page of the app as the proof.
 *
 *   /.well-known/mcp-registry-auth     MCP_REGISTRY_AUTH      "v=MCPv1; k=ed25519; p=<public key>" (official MCP Registry, HTTP login)
 *   /.well-known/openai-apps-challenge OPENAI_APPS_CHALLENGE  the token OpenAI's plugin submission shows
 *
 * Public keys and challenge tokens only: neither is a secret.
 */
export interface ListingEnv {
  MCP_REGISTRY_AUTH?: string;
  OPENAI_APPS_CHALLENGE?: string;
}

const PATHS: Record<string, keyof ListingEnv> = {
  "/.well-known/mcp-registry-auth": "MCP_REGISTRY_AUTH",
  "/.well-known/openai-apps-challenge": "OPENAI_APPS_CHALLENGE",
};

/** The proof for this path as plain text, 404 when it is not set, or null for any other path. */
export function listingProof(request: Request, env: ListingEnv | null | undefined): Response | null {
  const name = PATHS[new URL(request.url).pathname];
  if (!name) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const value = (env?.[name] ?? "").trim();
  if (!value || value.length > 4096 || /[\r\n]/.test(value)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  return new Response(request.method === "HEAD" ? null : value, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
