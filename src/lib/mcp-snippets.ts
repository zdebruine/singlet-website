// Shared MCP config snippets used by /docs, /docs/mcp and the home page.
import { SITE_BASE } from "./channel";
export const MCP_URL = `${SITE_BASE}/mcp`;
/** No account: read-only tools, vocabulary-only search, limited per network address (functions/mcp/public.ts). */
export const MCP_PUBLIC_URL = `${MCP_URL}/public`;

/** With no key: the client signs in when it connects (OAuth). Without sign-in or a key, initialize and every tools/call answer 401. */
export const claudeDesktopConfigNoKey = `{
  "mcpServers": {
    "singlet": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "${MCP_URL}"]
    }
  }
}`;

export function claudeDesktopConfig(key: string): string {
  return `{
  "mcpServers": {
    "singlet": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote", "${MCP_URL}",
        "--header", "Authorization: Bearer ${key}"
      ]
    }
  }
}`;
}

export const cursorConfigNoKey = `{
  "mcpServers": {
    "singlet": { "url": "${MCP_URL}" }
  }
}`;

export function cursorConfig(key: string): string {
  return `{
  "mcpServers": {
    "singlet": {
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer ${key}" }
    }
  }
}`;
}

export function claudeCodeConfig(key: string): string {
  return `claude mcp add --transport http singlet ${MCP_URL} \\
  --header "Authorization: Bearer ${key}"`;
}

export const claudeCodeConfigNoKey = `claude mcp add --transport http singlet ${MCP_URL}`;

/** Codex: add the server, then sign in (OAuth). */
export const codexConfigNoKey = `codex mcp add singlet --url ${MCP_URL}
codex mcp login singlet`;

export const vscodeConfigNoKey = `{
  "servers": {
    "singlet": { "type": "http", "url": "${MCP_URL}" }
  }
}`;

export function vscodeConfig(key: string): string {
  return `{
  "servers": {
    "singlet": {
      "type": "http",
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer ${key}" }
    }
  }
}`;
}
