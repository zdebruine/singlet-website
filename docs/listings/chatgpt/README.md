# ChatGPT app directory

Submission package for the OpenAI app directory (platform.openai.com → Apps / plugins). Files here:

| File | What it is |
| --- | --- |
| `plugin.json` | Listing fields (name, descriptions, URLs, prompts, keywords, auth). |
| `mcp.json` | The server: `https://singlet.bio/mcp/public`, no account. |
| `skills/get-started/SKILL.md` | How the assistant should use the tools. |
| `assets/` | Not stored here: copied from `public/` when the ZIP is built (below). |

## Endpoint and auth

The package points at `/mcp/public` with `auth.type: "none"`: ChatGPT reviewers sign in to nothing, every listed tool
reads, and no tool writes (`save_cohort` is not on that endpoint). Public listings may not use API keys. Pointing it at
`/mcp` instead (`auth.type: "oauth"`) means every call needs an account; `"mixed"` needs the change described in
[`../../MCP-PUBLIC-ACCESS.md`](../../MCP-PUBLIC-ACCESS.md) option B. That is the owner's decision.

If the owner chooses `/mcp` with OAuth: the server accepts any `https` redirect URI through dynamic client registration, so
`https://chatgpt.com/connector_platform_oauth_redirect` needs no change; it already returns `iss` on the redirect (RFC 9207).

## Tool annotations

Every tool sets `readOnlyHint`, `destructiveHint` and `openWorldHint` explicitly (checked by `src/test/mcp-parity.test.ts`).
`openWorldHint` is `false` for all tools: they read the singlet.bio catalog only.

## Test cases (the form asks for 5 that should call the app and 3 that should not)

Should use singlet.bio:

1. "Find single-cell RNA-seq datasets of human lung fibrosis with healthy controls." → `search_datasets` (organism human, tissue lung, disease fibrosis); answer lists studies with sample and cell counts and a loader line.
2. "What is in GSE138867 and how do I load it in Python?" → `get_study`; answer names samples, conditions and `singlet.load("GSE138867")`.
3. "Which samples in GSE138867 passed QC, and how many cells were called?" → `get_sample_qc`.
4. "Give me a download manifest for all human PBMC 10x studies." → `export_manifest`; answer has a CSV/JSON manifest URL.
5. "How many T cells from human blood are in the atlas, and in which diseases?" → `search_cells` or `find_cells`; answer gives counts by disease.

Should not use singlet.bio:

1. "Explain what a UMAP plot shows." (general knowledge)
2. "Find clinical trials for idiopathic pulmonary fibrosis." (clinical trials, not single-cell data)
3. "Write a Python function to normalise a count matrix." (code, no catalog lookup)

## Build the ZIP

From the repository root:

```bash
rm -rf /tmp/singlet-app && mkdir -p /tmp/singlet-app/assets && cp -r docs/listings/chatgpt/plugin.json docs/listings/chatgpt/mcp.json docs/listings/chatgpt/skills /tmp/singlet-app/ && cp public/icon-512.png /tmp/singlet-app/assets/logo.png && cp public/icon-192.png /tmp/singlet-app/assets/icon.png && (cd /tmp/singlet-app && zip -r ../singlet-app.zip .)
```

## What the owner still has to do

1. Verify the domain: the form gives a token; set it as the Pages variable `OPENAI_APPS_CHALLENGE` (Production) and redeploy.
   `https://singlet.bio/.well-known/openai-apps-challenge` then returns it as plain text (`functions/_shared/listing-verify.ts`).
   The variable is not a secret; it can be removed after verification.
2. Decide the endpoint and auth (above). If `/mcp` with OAuth: create a reviewer account without MFA or email codes. GitHub or
   Google sign-in are the only methods, so this is a dedicated GitHub account; give its password in the form.
3. Record a short demo video (search, open a study, get the loader) and give its URL.
4. Build the ZIP, upload it, paste the test cases above, add release notes ("First release.").
5. Confirm the listing fields: developer name, category, support URL (proposed: GitHub issues; a support email if one is created).
