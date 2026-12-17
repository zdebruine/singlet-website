# BioContextAI registry

`meta.yaml` is the entry for the BioContextAI registry (biomedical MCP servers). It follows the registry's schema
(schema.org `SoftwareApplication`); the registry's CI validates it on the pull request.

The registry asks for an open-source (OSI) license, a public repository, free academic access, a biomedical focus and
documentation. This repository is MIT, public, the data is CC0 and the account the server asks for is free; docs are at
https://singlet.bio/docs/mcp.

## What the owner still has to do

1. Fork `github.com/biocontext-ai/registry`.
2. Copy `meta.yaml` to `servers/zdebruine-singlet-website/meta.yaml` (the folder name is `<owner>-<repo>`).
3. Open a pull request and answer the reviewers. Edit the maintainer list if others should be named.
