/**
 * https://singlet.bio/mcp/public — the older address of the MCP server that once answered without an account.
 *
 * Every tool needs a free account now (docs/USAGE-CAP.md), so this address answers exactly as /mcp does: initialize, tools/call and
 * resources/read without a credential are HTTP 401 with the WWW-Authenticate challenge that starts sign-in. ping, tools/list, prompts and
 * the description on GET stay open, so a directory that lists this address can still index the tools.
 */
import type { AppEnv } from "../_shared/env";
import { mcpGetHandler, mcpPostHandler } from "../mcp";
import { CORS_HEADERS } from "../_shared/cors";

export const onRequestPost: PagesFunction<AppEnv> = mcpPostHandler({ pub: true });
export const onRequestGet: PagesFunction<AppEnv> = mcpGetHandler({ pub: true });
export const onRequestOptions: PagesFunction<AppEnv> = async () => new Response(null, { status: 204, headers: CORS_HEADERS });
