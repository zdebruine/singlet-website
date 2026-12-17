# Connector listings

Ready submissions for the directories that list remote MCP servers, checked against each directory's requirements as published on
2026-12-17. Nothing here has been submitted. Each file ends with what the owner still has to do.

| Directory | File | Auth listed | Owner still has to |
|---|---|---|---|
| Official MCP Registry | [server.json](server.json), [MCP-REGISTRY.md](MCP-REGISTRY.md) | OAuth (`/mcp`) and none (`/mcp/public`) | create a signing key, set `MCP_REGISTRY_AUTH`, run `mcp-publisher` |
| Claude Connectors Directory | [CLAUDE-DIRECTORY.md](CLAUDE-DIRECTORY.md) | OAuth with dynamic client registration | pick a support contact, set up a reviewer account, submit in the portal |
| ChatGPT plugins (OpenAI) | [chatgpt/](chatgpt/) | none (`/mcp/public`), or OAuth after the decision in [../MCP-PUBLIC-ACCESS.md](../MCP-PUBLIC-ACCESS.md) | verify the developer identity, set `OPENAI_APPS_CHALLENGE`, record the demo video, upload the ZIP |
| BioContextAI registry | [biocontext/meta.yaml](biocontext/meta.yaml) | — | open the pull request on `biocontext-ai/registry` |
| Glama, mcp.so, PulseMCP, Smithery | [OTHER.md](OTHER.md) | — | mostly nothing: they read the official registry |

For an organization deciding whether to allow the connector: [../MCP-ORG-APPROVAL.md](../MCP-ORG-APPROVAL.md).

## Server against the directories' rules

| Requirement | Who asks | Status |
|---|---|---|
| Streamable HTTP at a public https URL | all | `https://singlet.bio/mcp`, `https://singlet.bio/mcp/public` |
| OAuth 2.1 with PKCE S256 advertised; 401 with `WWW-Authenticate: Bearer resource_metadata=…` without a token | Claude, OpenAI | yes (`functions/_shared/mcp-oauth.ts`); `code_challenge_methods_supported: ["S256"]` |
| Protected resource metadata `resource` equals the MCP URL | Claude | yes (`/.well-known/oauth-protected-resource/mcp`) |
| Dynamic client registration or client ID metadata documents | Claude, OpenAI | both; any https redirect URI and http loopback, so `https://claude.ai/api/mcp/auth_callback` and `https://chatgpt.com/connector_platform_oauth_redirect` need no allowlist |
| RFC 9207 `iss` on the authorization response | OpenAI (for the fixed redirect URI) | yes (`authorization_response_iss_parameter_supported: true`) |
| Refresh tokens rotated; expired refresh answers `invalid_grant` | Claude | yes (60-day refresh token, replaced on every use) |
| Every tool has a title and explicit `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` | Claude, OpenAI | yes; `src/test/mcp-parity.test.ts` enforces it. Only `save_cohort` writes |
| Tool names ≤ 64 characters, snake_case | Claude, OpenAI | yes (enforced by the same test) |
| Server name, description, website and icons in `serverInfo` | MCP 2025-11-25, registry | yes (`SERVER_INFO` in `functions/mcp.ts`, version 1.2.0) |
| Privacy policy | Claude, OpenAI | `https://singlet.bio/privacy` (covers what the connector records: section on MCP) |
| Terms of service | OpenAI | `https://singlet.bio/terms` |
| Documentation | Claude, BioContextAI | `https://singlet.bio/docs/mcp` |
| Support contact | Claude, OpenAI | **open**: the site has a feedback form but no support address or page. Proposed: `https://github.com/zdebruine/singlet-website/issues` as the support URL, plus an email address the owner reads |
| Test account a reviewer can use without 2FA, email codes or magic links | Claude (Verified review), OpenAI | **open**: sign-in is Google or GitHub only, which usually asks for a device check. `/mcp/public` needs no account and serves every read-only tool; see [../MCP-PUBLIC-ACCESS.md](../MCP-PUBLIC-ACCESS.md) |
| Domain proof served from the site | MCP Registry (HTTP login), OpenAI | `/.well-known/mcp-registry-auth` and `/.well-known/openai-apps-challenge` answer the Pages variables `MCP_REGISTRY_AUTH` and `OPENAI_APPS_CHALLENGE` (`functions/_shared/listing-verify.ts`); 404 until set |
| Public source repository under an OSI licence | BioContextAI | this repository, MIT |
| At least three example prompts | Claude (3), OpenAI (5 positive, 3 negative) | in each file |
