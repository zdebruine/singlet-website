# Workspace (/analyze)

Status 2026-12-04: first version on a preview, not linked from the navigation. Pages: `/analyze` and `/analyze/connect`.

The flow: set a cell filter with live counts and save it as a named group, or pick a curated contrast to fill two groups at once;
ask in chat for an analysis; the request maps to one tool from the library, which runs in the browser or on a machine the user
connects; keep the plots that work and export a PDF or LaTeX source.

## Pieces

| Piece | Where |
|---|---|
| Tool library (specs: params as JSON Schema, cost model, methods template, plot templates) | `functions/_shared/workspace/tools.ts` |
| Chat routing: keyword rules first, then the model only to pick a tool and fill its schema | `functions/_shared/workspace/route.ts` |
| API: chat, curated contrasts, plot votes and templates, connected machines | `functions/api/workspace/[[path]].ts` |
| Tables (tool requests, plot votes, templates, machine ownership) | `schema/044_workspace.sql` (applied) |
| Browser target: draw cells, read decoded counts, pseudobulk, Welch test | `src/lib/workspace/engine.ts`, `de-job.ts`, `worker.ts` |
| Targets (browser, connected via the relay) and placement | `src/lib/workspace/targets.ts`, `place()` in `tools.ts` |
| Plots: spec to scene, drawn as SVG on the page and vector PDF in documents | `src/lib/workspace/plot.ts`, `plot-adapter.tsx` |
| Documents: PDF typeset in the browser; LaTeX bundle (main.tex, figure PDFs, CSV tables) | `src/lib/workspace/doc.ts` |
| Page | `src/pages/Analyze.tsx`, `src/pages/AnalyzeConnect.tsx`, `src/components/analyze/*` |

## Chat

A message goes to `POST /api/workspace/chat`. Rules map named analyses ("differential expression", "composition", "volcano") and
their settings ("padj 0.01", "800 cells") with no model call. Anything else goes to the site's model (Workers AI, `AI_MODEL`)
through the same metered allowance as AI search; the model returns a tool id and a params object, which are checked against the
registry and the tool's schema like any other input. The model never writes code, methods text or plots. A request no tool covers is
answered plainly and stored in `workspace_tool_request`, the list of tools people ask for.

## Compute

Placement (`place()`) compares a job's cell count with each tool's cost model and the attached targets: the browser when the tool
has a browser kernel and the cells fit (`browser_max_cells`), otherwise a connected machine that has the tool, otherwise advice
(use fewer cells, or connect a machine).

The browser's differential expression reads cells this way: `/api/cells/slice` gives each group's (sample, columns); at most
`max_cells_per_sample` per sample and `max_cells_per_group` per group are kept; `POST data.singlet.bio/s1/cidx/export` with those
cells returns decoded gene counts (spliced plus unspliced) as 10x-style files; the worker sums cells per sample and runs Welch's
t-test on log2-CPM pseudobulks with Benjamini-Hochberg adjustment. No account is needed; the data host's anonymous daily
allowance applies.

Connected machines pair through the connector relay (`RELAY_URL`, secret `RELAY_TOKEN`). The relay knows one site credential; this
site keeps which user owns which machine (`workspace_target`) and forwards only job-spec fields (tool, version, params, inputs).

## Documents

Pinned results compile two ways from one document model: a PDF typeset in the browser (vector figures from the same scenes the page
draws; tens of milliseconds for a few figures), and a LaTeX bundle that compiles with `pdflatex` or `tectonic` anywhere TeX is
installed. A TeX engine is not run in a Worker (no native binaries) or in the browser (a wasm TeX engine downloads tens of
megabytes of engine and fonts before its first page). Methods paragraphs are each tool's template filled with recorded values.

## Stubbed or interim

- Browser kernels are JavaScript (`engine.ts`: Welch's t-test on log2-CPM pseudobulks) until the wasm build of the tool library
  (`@singlet/compute`, `runTool(job)`, limma-voom on TMM pseudobulks) is published; `BrowserTarget` is the switch point and the job
  and result shapes already match it.
- Plots use the interim renderer in `plot.ts` until the plot system's renderer (`src/plot`, spec `singlet-plot/1`) is merged to main;
  `plot-adapter.tsx` is the single switch point. Its spec differs from the interim one (`data.table`, `encoding`, `view`), so the
  switch maps the volcano, composition and dot specs.
- Connected machines run the connector's own tools (today `cells.summary` and a debug echo); differential expression on a
  connected machine waits for the library build there. Compiling LaTeX on a connected machine is not wired yet.
- The `singlet-connect` client is not yet published to PyPI; the pairing page shows the command it takes.
- The relay is the development deployment, with one site credential standing in for per-account binding on the relay side.
- Thumbs up saves the spec to the visitor's templates (`workspace_template`); templates are not yet offered back as defaults.
- Results are kept in the browser (localStorage); there is no server-side result cache yet.
