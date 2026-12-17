# Approving the singlet.bio connector in an organization

For IT, security or research-computing staff deciding whether members may connect singlet.bio to an AI assistant
(Claude, ChatGPT or another MCP client). The privacy policy at https://singlet.bio/privacy (section 6) is the authority; this page summarises it.

## What it is

A remote MCP server that reads a public catalog: single-cell RNA-seq studies from NCBI GEO, reprocessed by singlet.bio. The data is
public and CC0. The server holds no member data beyond what is listed below, and no tool can change anything outside the member's own
singlet.bio account.

| | |
| --- | --- |
| Endpoint with sign-in | `https://singlet.bio/mcp` (Streamable HTTP) |
| Endpoint without sign-in | `https://singlet.bio/mcp/public` (read-only tools, rate-limited per network address) |
| Hosts contacted | `singlet.bio` (server, sign-in); `data.singlet.bio` (file downloads, only when a member follows a download link or runs a loader) |
| Source code | https://github.com/zdebruine/singlet-website (MIT) |
| Hosting | Cloudflare (Pages, D1, R2) |

## Tools

Every tool reads, except `save_cohort`, which saves a list of studies to the member's own singlet.bio account (not on the public
endpoint). Each tool declares `readOnlyHint`, `destructiveHint` and `openWorldHint`; none reaches other services.
The full list with what each does: https://singlet.bio/docs/mcp.

## Sign-in

OAuth 2.1 with PKCE (S256), dynamic client registration and client ID metadata documents. Members sign in to singlet.bio with GitHub or
Google; singlet.bio receives the name and email address from that provider. One scope, `mcp`. Access tokens last one hour; refresh tokens
60 days and are replaced on every use. A member can revoke a connection at https://singlet.bio/account. Personal API keys are also
accepted (`Authorization: Bearer`) for clients without OAuth.

## What the server receives and keeps

- Only the arguments of each tool call (for example a search question or a GEO accession), never the rest of the conversation.
- A log entry per call: time, tool, arguments (cut to about 2 KB), outcome, duration, answer size, the client's name and the account
  (or, on `/mcp/public`, a salted hash of the network address). Kept one year; seen by site administrators only.
- Call counts per account, tool and month (24 months; public endpoint about 90 days) and short-lived rate-limit counters.
- A search question goes to a language model only when the member's client asks for the server's reading (`interpret: "ai"`);
  section 3 of the privacy policy says where that runs. By default questions are read with a fixed vocabulary and no model.

Nothing is sold or shared. There is no advertising.

## Allowing it

- **Claude (Team, Enterprise):** an owner adds it as a custom connector in the organization's connector settings with the URL
  `https://singlet.bio/mcp`; members then connect and sign in. Once it is in the Claude connectors directory it can be enabled from there.
- **ChatGPT (Business, Enterprise, Edu):** a workspace admin allows the app, or adds the URL as a custom connector where the workspace
  permits it.
- **Other MCP clients:** the same URLs; clients without OAuth can use a personal API key.
- **Without accounts:** `https://singlet.bio/mcp/public` gives every read-only tool with no sign-in and no personal data beyond the
  hashed network address.

Network allowlists need `singlet.bio` and `data.singlet.bio` on HTTPS (443).

## Questions

Open an issue at https://github.com/zdebruine/singlet-website/issues or use the feedback form on the site.
