# Official MCP Registry

Registry: https://registry.modelcontextprotocol.io (preview). Publishing is done with the `mcp-publisher` CLI; there is no human
review. Directories such as PulseMCP and Glama read entries from it.

## The entry

[server.json](server.json), validated against `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`:

- `name`: `bio.singlet/atlas`. A reverse-DNS name needs proof of the domain singlet.bio (below). The alternative,
  `io.github.zdebruine/singlet`, needs only a GitHub login but ties the name to a personal account.
- two remotes: `https://singlet.bio/mcp` (sign-in) and `https://singlet.bio/mcp/public` (no account, read-only tools).
- `version` matches `SERVER_INFO.version` in `functions/mcp.ts` (`src/test/listings.test.ts` checks it). A published version cannot
  be changed: bump both for the next publication.

## Domain proof over HTTP (no DNS change)

The registry fetches `https://singlet.bio/.well-known/mcp-registry-auth` (no redirects, `User-Agent: mcp-registry/1.0`, from Google
Cloud addresses) and expects `v=MCPv1; k=ed25519; p=<public key>`. The site answers that path with the Pages variable
`MCP_REGISTRY_AUTH` (`functions/_shared/listing-verify.ts`); until the variable is set it answers 404.

## What the owner still has to do

1. Make a key on your own machine (OpenSSL 3 or later), and keep `key.pem` out of this repository:
   ```bash
   openssl genpkey -algorithm Ed25519 -out key.pem
   ```
   ```bash
   echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
   ```
2. Cloudflare → Pages → singlet → Settings → Variables and Secrets → Production: add `MCP_REGISTRY_AUTH` with the line printed
   above (a public key, not a secret), then redeploy. Check `curl -s https://singlet.bio/.well-known/mcp-registry-auth`.
3. If Cloudflare's bot settings challenge unknown clients, make sure a request with `User-Agent: mcp-registry/1.0` gets a 200
   (Security → Events shows blocks).
4. Install the CLI (`brew install mcp-publisher`, or a release binary from github.com/modelcontextprotocol/registry), then from
   `docs/listings/`:
   ```bash
   mcp-publisher login http --domain singlet.bio --private-key "$(openssl pkey -in key.pem -outform DER | tail -c 32 | xxd -p -c 64)"
   ```
   ```bash
   mcp-publisher publish
   ```
5. Check the entry: `https://registry.modelcontextprotocol.io/v0.1/servers?search=bio.singlet`.

Instead of step 2, a DNS TXT record on the apex works too (`singlet.bio. TXT "v=MCPv1; k=ed25519; p=…"`, then
`mcp-publisher login dns`); that is a DNS change, so it is left to the owner.
