# Workspace plot renderer

`src/plot/` draws the single-cell figures the workspace shows next to a chat: embeddings, volcano and MA plots, dot plots,
heatmaps, violins, composition bars, enrichment, trajectories and line plots, alone or as linked panels. One declarative spec
feeds the interactive view and the publication export. The unlisted page `/plot-gallery` renders every template from real
atlas cells and runs the browser benchmark behind the limits below.

## Spec decision: `singlet-plot/1`

We use our own spec and keep Vega-Lite's vocabulary. A spec names a template, binds the template's channels to columns of one
result table and carries view state:

```json
{
  "$schema": "singlet-plot/1",
  "template": "embedding",
  "title": "PBMC cell types",
  "data": { "table": "cells", "ids": "cell_id" },
  "encoding": { "x": { "field": "umap_1" }, "y": { "field": "umap_2" }, "color": { "field": "lineage", "type": "nominal" } },
  "view": { "highlight": { "field": "lineage", "values": ["B cells"] }, "hidden": { "lineage": ["Platelets"] } }
}
```

Channel names (`x`, `y`, `color`, `size`, `label`, `facet`, …) and field types (`quantitative`, `nominal`, `ordinal`) follow
Vega-Lite, and the `custom` template accepts a small layered Vega-Lite subset (point, line, bar, area, rule and text marks over
linear, log or band scales). Template kinds match the forge figure bundle (`embedding`, `trajectory`, `volcano`, `dotplot`,
`composition`, `heatmap`, `custom`) plus `ma`, `violin`, `enrichment` and `line`. Several specs compose with
`{ "template": "panels", "panels": [...], "link": { "selection": true, "categories": true } }`.

Why not Vega-Lite itself:

- Its runtime draws SVG or Canvas 2D without WebGL, so a million-point embedding with lasso selection by row id falls outside
  what it was built for. Ours draws points with WebGL and keeps every other mark in SVG.
- The language model fills template slots instead of composing marks, scales and legends. Plots then share fonts, margins,
  palettes and label rules without the model having to get them right each time.
- Linked selection, session-fixed category colors, fold-to-Other and collision-avoided labels are template behavior here. In
  Vega-Lite each would be per-spec configuration.

Why not the forge bundle (`singlet-figure-bundle/1`): it describes a published page of finished figures with their data
files. The workspace needs view state that the user changes after the model sets it, and a template a user can save and refill.

A saved template is a spec whose table and fields are `$slots` (`toTemplate`, `instantiate` in `spec.ts`); zoom, selection and
search are dropped when saving. Specs validate with zod (`parseSpec`, `safeParseSpec`), and a spec that names a missing column
draws a message instead of throwing.

## How it draws

Each template turns a spec and a table into a frame of pixel-space primitives (rects, lines, paths, circles, text, images) plus
an optional points layer. The same frame feeds three back ends:

- Interactive (`PlotView`): SVG under the points, a WebGL points canvas (Canvas 2D fallback), SVG over the points for labels and
  the legend. Pan and zoom move only the WebGL domain during a gesture; the template rebuilds when the gesture ends.
- SVG export at journal widths (89, 120 and 183 mm). Above 20,000 points the points layer is embedded as a 600 dpi image so the
  file stays small; text, axes and legends stay vector.
- PDF export from the same frame (PDF 1.4, Helvetica, Flate images). Text layout uses Helvetica metrics so the PDF matches the
  screen.

Interaction: hover details, lasso and box selection (returned as a `CellSelection` the chat can use: table, ids, rows and a
one-line description), wheel zoom and drag pan, click a legend row to hide a level and shift-click to isolate it, search a gene
or label, and linked selection across panels through a `LinkBus` (by row on the same table, by id across tables). The model
sets the first filters and highlights in `view`; the user's changes come back through `onViewChange`. The thumbs-up button
returns a saved template through `onSaveTemplate`.

## Rules

| Rule | Value | Why |
|---|---|---|
| Colored levels per categorical field | 10, the rest fold into Other | Ten slots pass the color-vision check on adjacent pairs in both themes |
| Legend rows | 12, then "+N more" | Legend stays shorter than the plot |
| Direct labels per panel | 14, top hits only, collision-avoided with leader lines | Labels stay readable at single-column width |
| Facets | 12 | Panels stay above a readable height |
| Groups on a categorical axis | 24 | Tick labels stay legible when rotated |
| Genes on a dot plot or heatmap rows | 60 / 200 | Row labels stay readable; past this, filter first |
| SVG marks per non-point template | 8,000, then the grid becomes one image | See measurements |
| Vector points in export | 20,000, then a 600 dpi image | File size and viewer speed |

Category colors are fixed for the session: a level keeps its color across panels, filters and plots (`categoryColors`, stored
in sessionStorage). The categorical palette starts with brand teal and was ordered with a color-vision validator so adjacent
slots stay distinct for common color-vision deficiencies in light and dark themes. Scatter plots also label cluster centroids,
so identity never rests on color alone. Continuous values use a one-hue teal ramp, or blue to grey to orange when the values
straddle zero. Themes follow `prefers-color-scheme`; exports always use the light theme.

## Measured limits

Reference laptop: Intel i7-1185G7 with Iris Xe integrated graphics, 16 GB, Chrome, 640 × 460 px plot.

Measured with the gallery's benchmark (`/plot-gallery`, "Run benchmark") on 2026-12-04. Each step pans synthetic points for about
a second. Frame time is the median cost of one frame with a GPU sync, which stays comparable when the browser throttles a
background tab. The laptop's CPU was saturated by other work during this run, so CPU-bound numbers (canvas 2D, setup times)
read high; the GPU frame times are the ones the limits rest on.

| Layer | Points or marks | Frame (median) | Setup |
|---|---|---|---|
| WebGL points | 100,000 | 3.4 ms | 0.1 s |
| WebGL points | 500,000 | 7.6 ms | 0.4 s |
| WebGL points | 1,000,000 | 12.6 ms | 0.9 s |
| WebGL points | 2,000,000 | 51.8 ms | 1.9 s |
| WebGL points | 4,000,000 | 51.5 ms | 3.6 s |
| Canvas 2D points | 50,000 | 89 ms | <0.1 s |
| Canvas 2D points | 200,000 | 199 ms | 0.2 s |
| SVG circles | 4,000 | 3.5 ms | 0.2 s |
| SVG circles | 16,000 | 7.1 ms | 0.8 s |
| SVG heatmap cells | 8,000 | 4.2 ms | 0.5 s |
| SVG heatmap cells | 32,000 | 10.2 ms | 2.0 s |

What the renderer does with these numbers:

- A 60 fps frame has 16.7 ms. WebGL fits one million points in it and not two, so `glInteractive` is 1,000,000: above it, a pan
  or zoom draws every k-th point (through a strided attribute, keeping draw order) and the full set returns when the gesture ends.
- The canvas 2D fallback, used only without WebGL, applies the same rule at 100,000 points.
- SVG cost grows mainly in setup: building the DOM for 8,000 marks takes about half a second, so non-point templates switch to one
  image above 8,000 marks (`svgMarks`), and point layers above 4,000 points go to WebGL (`svgPoints`).
- Memory: a one-million-point scene holds its coordinates, colors and draw order in typed arrays (16 bytes a point in the points layer); CI checks it stays under 64 MB.

## Performance gate

`src/plot/plot.test.ts` runs in CI with the rest of `npm run check`. Every gallery template must build in both themes within
120 ms on the reference laptop and export to SVG and PDF. A synthetic one-million-point embedding must build within 400 ms and
hold less than 64 MB, with point picking under 250 ms and a lasso under 150 ms. CI runners and busy laptops are slower than the
reference machine, so the test first times a fixed workload (sorting 200,000 numbers, about 15 ms on the reference laptop) and
scales the time budgets by the slowdown. Memory budgets are not scaled. A template that becomes several times slower than its
budget fails the build whatever the machine.

## Example data

`public/plot-gallery/` holds the gallery's tables, built from 23,336 cells of six samples of GSE165080 (human PBMC) exported
from the atlas. They are examples for the renderer, not findings. Regenerate them with:

```sh
node --max-old-space-size=8000 scripts/plot-gallery/build-examples.mjs \
  --umap <folder with node_modules/umap-js> --genesets <MSigDB Hallmark 2020 gene-set text file> \
  --out public/plot-gallery <export_cells folders...>
```

The script log-normalizes counts, picks 2,000 variable genes, runs PCA and a seeded UMAP, tests CD14 against CD16 monocytes
(Welch t-test, Benjamini-Hochberg), computes marker summaries, a hallmark enrichment (hypergeometric test), an interferon-alpha
score, and a B-lineage ordering along the first principal component. That ordering is labeled as such in the gallery; it is not
a fitted trajectory.

## Using it

```tsx
import { PlotView, LinkBus, fromRows, type PlotSpec } from "@/plot";

// spec: a PlotSpec from the result envelope's plot_specs[] (validate with safeParseSpec first)
const bus = new LinkBus();
<PlotView spec={spec as PlotSpec} table={fromRows("cells", rows, { id: "cell_id" })} bus={bus}
  onSelect={(sel) => chat.attach(sel)} onViewChange={(view) => save(view)} onSaveTemplate={(t) => keep(t)} />
```
