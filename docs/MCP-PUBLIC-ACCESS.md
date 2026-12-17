# Connector without an account: options for the owner

Nothing here changes the server. It sets out what could work without signing in, at what limits and cost, so the owner can decide.

**Decided 2026-12-17: option A.** Both endpoints stay as they are; the listings use `/mcp` (OAuth) for Claude and `/mcp/public` (no auth)
where a directory wants one URL without sign-in.

## Today

| Endpoint | Account | Tools | Limits |
| --- | --- | --- | --- |
| `https://singlet.bio/mcp` | required for `initialize`, `tools/call`, `resources/read` (HTTP 401 starts sign-in) | all | 60 calls a minute per account (`MCP_RATE_PER_MIN`) |
| `https://singlet.bio/mcp/public` | none | every tool with `readOnlyHint` (all but `save_cohort`); search reads questions with the vocabulary only, no model | 60 calls an hour per network address (`MCP_PUBLIC_RATE_PER_HOUR`), 5,000 calls a day for all addresses together (`MCP_PUBLIC_DAILY_CAP`) |

Every tool but `save_cohort` only reads, so every read-only tool already works without an account on `/mcp/public`. What needs an
account is saving a cohort and asking the server's model to read a question (`interpret: "ai"`, metered per account).

## Cost of an anonymous call

| Item | Per call | At the daily cap (5,000 calls, 150,000 a month) | Included in Workers Paid |
| --- | --- | --- | --- |
| Function requests | 1 | 150,000 a month | 10M a month |
| D1 rows written: address and all-visitor counters, monthly count per tool, one call-log row and its two indexes | about 8 | 1.2M a month | 50M a month, then $1.00 per million |
| D1 rows read | varies by tool | a bound: even 100,000 rows a call is 15 billion a month | 25 billion a month |
| CPU | a few ms | under 1M ms a month | 30M ms a month |

At today's cap the public endpoint costs nothing beyond the plan. Raising the cap to 20,000 a day writes about 4.8M rows a month, still
inside the allowance if the rest of the site stays where it is. The daily cap is what bounds the bill; the per-address limit only spreads it.

## Options

**A. Keep both endpoints as they are.** List `/mcp` (OAuth) in the Claude directory and `/mcp/public` (no auth) in the ChatGPT,
BioContextAI and official registries. Two URLs to explain; no code change.

**B. One endpoint that asks for sign-in only when needed.** `/mcp` answers `initialize` and `tools/list` without a credential and runs
read-only tools under the public limits. `save_cohort` and `interpret: "ai"` answer:
- for Claude: HTTP 401 with `WWW-Authenticate` on that `tools/call` (Claude starts sign-in only on a 401, never on a tool error);
- for ChatGPT: a tool error carrying `_meta["mcp/www_authenticate"]`, with each tool's `securitySchemes` listing `noauth` and/or `oauth2`
  (listing auth type `mixed`).

One URL for every directory and no reviewer account needed for the read-only tools. Costs as above for anonymous calls; signed-in use
is unchanged. Work: about a day in `functions/mcp.ts` and its tests; `/mcp/public` can stay as an alias.

**C. Keep A or B and raise the public limits.** For example 120 calls an hour per address and 20,000 a day (about 4.8M rows written a
month). Set with the two Pages variables; no code change.

**D. Write less per anonymous call.** Keep the counters but drop the per-call log row for anonymous calls (monthly counts per tool
remain), about 3 rows per call instead of 8. Smaller cost, less to see when debugging public use.

The decision does not block any listing: every file under `docs/listings/` works with option A.
