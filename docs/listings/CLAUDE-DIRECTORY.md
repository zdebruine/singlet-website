# Claude Connectors Directory

Submit at https://claude.ai/directory/manage → Submit new → MCP connector (needs a Pro, Max, Team or Enterprise account; on Team or
Enterprise, an Owner). Rules: https://claude.com/docs/connectors/building/review-criteria, the Anthropic Software Directory Policy
(https://support.claude.com/en/articles/13145358). New listings appear as Community; Anthropic may escalate one to Verified review,
and a reviewer then emails for test access. Escalations: mcp-review@anthropic.com.

## Portal answers

**1. Connection.** `https://singlet.bio/mcp`

**2. Tools.** Synced from the server: 26 tools, each with a title and explicit `readOnlyHint` / `destructiveHint` /
`idempotentHint` / `openWorldHint`. Only `save_cohort` writes (it saves a named list of studies to the signed-in account; it deletes
nothing).

**3. Listing.**

| Field | Value |
|---|---|
| Name | singlet.bio |
| One-liner (≤ 200) | Search and load public single-cell RNA-seq studies from GEO, reprocessed from raw reads with one pipeline. |
| Categories | Science & research; Data; Healthcare & life sciences (pick what the form offers) |
| Documentation | https://singlet.bio/docs/mcp |
| Privacy policy | https://singlet.bio/privacy |
| Support contact | **owner to decide** (see README: no support address exists yet) |
| Icon | `public/icon-512.png` (512 × 512 PNG); `public/favicon.svg` if the form takes SVG |
| Slug (permanent) | `singlet-bio` |

Description (≤ 2,000):

> singlet.bio is a catalog of public single-cell RNA-seq studies from NCBI GEO, reprocessed from all of their raw reads in SRA with one
> pipeline. Each sample has count matrices, a per-cell table, QC and provenance, with per-cell labels for cell type (Cell Ontology),
> chromosomal sex and genetic ancestry. The data is CC0.
>
> With this connector Claude can find studies or cells from a plain-English question or structured filters (organism, tissue,
> disease, assay, cell type, labels), read everything the study page shows (samples, conditions, QC, completeness, curated design),
> and give the exact download link and the one-line Python or R command that loads a study. It can also export a download manifest
> for many studies, or the matching cells themselves as 10x-style files.
>
> Every number in an answer is computed from the catalog, not generated. Sign in with Google or GitHub; the first sign-in creates a
> free account. Downloads need no account.

**4. Use cases and prerequisites.** Finding public single-cell datasets for a question, checking a study's samples and QC before
downloading, assembling a cohort with matched controls, loading a study in Python or R. Prerequisite: a free singlet.bio account,
created at first sign-in. Reads data; writes only saved cohorts.

**5. Company.** DeBruine Lab, Grand Valley State University (as on the site's citation); website https://singlet.bio; primary contact:
owner.

**6. Authentication.** OAuth with dynamic client registration (`oauth_dcr`); client ID metadata documents also work. "Authentication
requirement": Always required (`/mcp` answers 401 to `initialize` without a token). If the owner chooses the lazy option in
[../MCP-PUBLIC-ACCESS.md](../MCP-PUBLIC-ACCESS.md), this becomes "Required when the server asks".

**7. Data handling.** Own API (singlet.bio's catalog on Cloudflare). No health data about the user: the data is published research
data from GEO; genotypes are not published. No sponsored content. The server keeps a log of tool calls (tool, arguments, timing) per
account, described in the privacy policy, and does not collect conversation content.

**8. Test and launch.** Run every tool once in MCP Inspector (`npx @modelcontextprotocol/inspector`, URL
`https://singlet.bio/mcp`) or as a custom connector in Claude, with the prompts below. Put no credentials in the portal.

**9 and 10.** The seven compliance acknowledgements, then submit.

## Example prompts (the policy asks for three)

1. "Find public single-cell datasets of human lung from idiopathic pulmonary fibrosis patients, with healthy controls."
2. "What is in GSE138867? List its samples, their conditions and QC, and give me the Python line to load it."
3. "How many T cells from human blood are in the atlas, split by disease? Export 2,000 of them as a matrix I can download."
4. "Build a download manifest (curl script) for every mouse brain 10x study with at least 20,000 cells."

## Review risks to fix or accept before submitting

- **Tool descriptions that name other tools.** The review criteria ask descriptions not to tell Claude to call other tools. These
  mention another tool by name as context: `list_bundle_files`, `find_cells`, `slice_cells`, `resolve_features`, `search_cells`,
  `get_cells_page`, `export_cells`, `build_contrast`, `list_cell_fields`, `get_contrast`. The cell tools are being changed in another
  pull request; reword them there if a reviewer objects.
- **Reviewer account.** Sign-in is Google or GitHub only. For Verified review, either create a dedicated Google account for reviewers
  (it may ask for phone verification on a new device), or point the reviewer at `https://singlet.bio/mcp/public`, which needs no
  account and serves every read-only tool.
- **Support contact** must exist before submission.

## What the owner still has to do

1. Choose the support contact (an email address you read, or the GitHub issues page) and add it to `/privacy` or `/docs/mcp`.
2. Decide the reviewer access (above).
3. Run the four prompts against `https://singlet.bio/mcp` as a custom connector.
4. Fill the portal with the answers above and submit.
