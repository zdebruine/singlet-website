-- Per-call log of MCP tool calls (functions/_shared/mcp-calls.ts), for the admin dashboard at /admin/mcp
-- (GET /api/admin/mcp-calls). One row per tools/call on /mcp and /mcp/public, written after the response
-- (waitUntil); tools/list, initialize, ping and resources are not logged. Kept 365 days (pruneToolCalls in
-- _shared/spend.ts). Each insert writes the row plus one row per index, so the indexes are kept to two.
-- Idempotent: safe to re-run.
CREATE TABLE IF NOT EXISTS mcp_calls (
  id           INTEGER PRIMARY KEY,   -- rowid; no AUTOINCREMENT (it writes sqlite_sequence on every insert)
  at           TEXT NOT NULL,         -- ISO-8601 UTC, when the call arrived
  subject      TEXT NOT NULL,         -- 'user:<id>' (OAuth or API key) or 'anon:<hash>' (public endpoint)
  user_id      TEXT,                  -- users.id when signed in
  endpoint     TEXT NOT NULL,         -- 'mcp' or 'public'
  client       TEXT,                  -- OAuth client name (oauth_clients.client_name), else the user-agent product token
  method       TEXT NOT NULL,         -- 'tools/call'
  tool         TEXT NOT NULL,
  args         TEXT,                  -- JSON arguments, cut to about 2 KB
  ok           INTEGER NOT NULL,      -- 1 = answered without an error
  error        TEXT,                  -- short error code or message
  ms           INTEGER,               -- time to answer
  result_bytes INTEGER,               -- length of the JSON result
  session      TEXT                   -- Mcp-Session-Id, when the client sends one
);
CREATE INDEX IF NOT EXISTS mcp_calls_at ON mcp_calls (at);
CREATE INDEX IF NOT EXISTS mcp_calls_user_at ON mcp_calls (user_id, at);
