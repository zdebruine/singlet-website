/**
 * The files of a download, planned before the click so the page can say what they will hold: one selection as a uniform or balanced
 * sample (src/lib/uniform.ts), or a comparison's two groups: the same number from each is one file that names each cell's group while
 * they fit in one; anything else is a file for each group.
 */
import { choicesWhere } from "./choices";
import type { Choices, Cube, Tally } from "./cube";
import { amountSteps, balancedParts, balancedReach, downloadReach, uniformParts } from "./download";
import { fitParts, type Part } from "./find-api";
import { FILE_CELLS, type UniSample } from "./uniform";

/** One set of cells to take: the whole selection, or one group of a comparison. */
export interface Take {
  name: string;
  choices: Choices;
  t: Tally;
}

/** The selection's matching cells per sample: every sample, one sample, or one study's. */
export function uniSamples(cube: Cube, perSample: ArrayLike<number>, only?: { sample?: number; study?: number }): UniSample[] {
  const size = cube.sampleSize();
  const out: UniSample[] = [];
  const add = (i: number) => perSample[i] > 0 && out.push({ gsm: cube.w.samples.gsm[i], study: cube.w.samples.study[i], organism: cube.sampleCodes.organism[i]?.[0] ?? -1, cells: perSample[i], size: size[i] });
  if (only?.sample !== undefined) add(only.sample);
  else for (let i = 0; i < cube.nSamples; i++) if (only?.study === undefined || cube.w.samples.study[i] === only.study) add(i);
  return out;
}

export interface Plan {
  /** the amounts on offer, up to everything the download can hold */
  steps: number[];
  /** the cells asked for, within what is there */
  target: number;
  /** the files: one set for a selection, one for each group when they do not fit in one file */
  sets: { name: string | null; parts: Part[] }[];
  /** cells the files will hold */
  cells: number;
  /** cells of each group, in a comparison */
  each: number[];
  studies: number;
  samples: number;
  /** studies that hold matching cells */
  of: number;
  /** the largest study's share of the cells */
  top: number;
}

export function planDownload(cube: Cube, takes: Take[], o: { want: number; even: boolean; equal: boolean }): Plan {
  const gIdx = gsmIndex(cube);
  const genesOf = (gsm: string) => Number(cube.w.samples.genes?.[gIdx.get(gsm) ?? -1]) || 2000;
  const cellsOf = (gsm: string) => Math.max(0, ...takes.map((x) => x.t.perSample[gIdx.get(gsm) ?? -1] ?? 0));
  const fit = (parts: Part[], equal = false) => fitParts(parts, genesOf, cellsOf, equal);
  const per = takes.map((x) => ({ ...x, where: choicesWhere(cube, x.choices), uni: uniSamples(cube, x.t.perSample) }));
  const pair = takes.length > 1;
  const even = o.even && !pair;
  const reach = per.map((x) => (even ? balancedReach(x.uni, x.where, x.choices.low) : downloadReach(x.uni, x.where, x.choices.low)).cells);
  const least = Math.min(...reach);
  const most = !pair ? reach[0] : o.equal ? 2 * least : reach.reduce((a, b) => a + b, 0);
  const steps = amountSteps(most, o.want);
  const target = Math.min(o.want, steps[steps.length - 1]);
  const sum = reach.reduce((a, b) => a + b, 0) || 1;
  const each = pair ? reach.map((r) => Math.min(r, Math.max(r > 0 ? 1 : 0, Math.round(o.equal ? target / 2 : (target * r) / sum)))) : [target];
  let sets: Plan["sets"];
  if (!target || (pair && !least)) sets = [];
  else if (pair && o.equal && target <= FILE_CELLS) {
    const gsms = per.map((x) => x.uni.map((u) => u.gsm));
    // the export takes the same number from every group of a file, so unequal shares never share one
    sets = [{ name: null, parts: fit([{ where: null, maxCells: each[0], low: per.some((x) => x.choices.low), groups: per.map((x, i) => ({ name: x.name, where: x.where, gsms: gsms[i] })) }], true) }];
  } else sets = per.map((x, i) => ({ name: pair ? x.name : null, parts: fit(even ? balancedParts(x.uni, each[i], x.where, x.choices.low) : uniformParts(x.uni, each[i], x.where, x.choices.low)) }));
  const st = new Map<number, number>();
  const samples = new Set<string>();
  for (const p of sets.flatMap((s) => s.parts)) {
    const xs = p.samples ?? (p.groups ?? []).flatMap((g) => (g.gsms ?? []).map((gsm) => ({ gsm, cells: cellsOf(gsm) })));
    const all = xs.reduce((a, x) => a + x.cells, 0) || 1;
    const of = (g: string) => cube.w.samples.study[gIdx.get(g) ?? -1];
    const count = new Map<number, number>();
    for (const x of xs) count.set(of(x.gsm), (count.get(of(x.gsm)) ?? 0) + 1);
    const cells = p.maxCells + (p.draw?.rest ?? 0);
    for (const x of xs) {
      const s = of(x.gsm);
      samples.add(x.gsm);
      st.set(s, (st.get(s) ?? 0) + (p.even ? cells / count.size / count.get(s)! : (cells * x.cells) / all));
    }
  }
  const total = [...st.values()].reduce((a, b) => a + b, 0);
  const studies = new Set(per.flatMap((x) => x.uni.map((u) => u.study)));
  return { steps, target, sets, cells: each.reduce((a, b) => a + b, 0), each, studies: st.size, samples: samples.size, of: studies.size, top: total ? Math.max(...st.values()) / total : 0 };
}

const memo = new WeakMap<Cube, Map<string, number>>();
/** Where each sample is in the atlas. */
export function gsmIndex(cube: Cube): Map<string, number> {
  const hit = memo.get(cube);
  if (hit) return hit;
  const m = new Map(cube.w.samples.gsm.map((g, i) => [g, i]));
  memo.set(cube, m);
  return m;
}

// ── the same cells from code ────────────────────────────────────────────────

export interface FileAsk {
  body: Record<string, unknown>;
  cells: number;
  /** the folder of its group, when each group is a file of its own */
  group?: string;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "group";
/** A folder or file name for each group, never the same twice. */
export const groupSlugs = (names: string[]): string[] => names.map((n, i) => (names.findIndex((m) => slug(m) === slug(n)) < i ? `${slug(n)}-${i + 1}` : slug(n)));

/** What each file asks the export for (without the layer), and the cells it gives over its files. */
export function fileAsks(sets: Plan["sets"]): FileAsk[] {
  const slugs = groupSlugs(sets.map((s) => s.name ?? ""));
  return sets.flatMap((s, i) =>
    s.parts.map((p) => ({
      body: {
        ...(p.groups ? { groups: p.groups.map((g) => ({ name: g.name, where: g.where })) } : { where: p.where ?? null }),
        ...(p.low ? { include_low_qc: true } : {}),
        ...(p.even ? { sampling: "balanced" } : {}),
        ...(p.draw ? { sampling: "uniform", total_cells: p.draw.total, ...(p.draw.studies ? { download_studies: p.draw.studies } : {}) } : {}),
      },
      cells: p.maxCells + (p.draw?.rest ?? 0),
      ...(s.name !== null ? { group: slugs[i] } : {}),
    }))
  );
}

/** A script that asks the export for exactly these files with an API key (a file of more than 10,000 cells continues its draw), then reads them. */
export function codeFor(lang: "python" | "r", files: FileAsk[], layers: string[], origin: string): string {
  const groups = [...new Set(files.flatMap((f) => (f.group ? [f.group] : [])))];
  const json = JSON.stringify(files);
  if (lang === "python")
    return [
      "# pip install -U singlet requests",
      "import json, os, requests, singlet",
      "",
      'KEY = os.environ["SINGLET_API_KEY"]  # from singlet.bio/account',
      `FILES = json.loads(r'''${json}''')`,
      `LAYERS = ${JSON.stringify(layers)}`,
      "",
      "for i, f in enumerate(FILES, 1):",
      '    folder = os.path.join("singlet_cells", f.get("group", ""))',
      "    os.makedirs(folder, exist_ok=True)",
      "    for layer in LAYERS:",
      '        left, after, page = f["cells"], None, 1',
      "        while left > 0:",
      '            body = {**f["body"], "max_cells": min(10000, left), "modality": layer, "format": "mtx"}',
      "            if after:",
      '                body["after"] = after',
      "            r = requests.post(",
      `                "${origin}/api/cells/export",`,
      "                json=body,",
      '                headers={"Authorization": f"Bearer {KEY}"},',
      "            )",
      "            r.raise_for_status()",
      '            with open(f"{folder}/part{i:02d}_{page:02d}_{layer}.zip", "wb") as out:',
      "                out.write(r.content)",
      '            left -= int(r.headers.get("X-Export-Cells") or 10000)',
      '            after, page = r.headers.get("X-Export-Draw-Next"), page + 1',
      "            if not after:",
      "                break",
      "",
      ...(groups.length ? ["# one AnnData for each group", `groups = {g: singlet.read_cells(f"singlet_cells/{g}") for g in ${JSON.stringify(groups)}}`] : ['adata = singlet.read_cells("singlet_cells")']),
    ].join("\n");
  const rjson = json.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return [
    '# remotes::install_github("Singlet-Bio/singlet", subdir = "r"); install.packages(c("httr2", "jsonlite"))',
    'key <- Sys.getenv("SINGLET_API_KEY")  # from singlet.bio/account',
    `files <- jsonlite::fromJSON('${rjson}', simplifyVector = FALSE)`,
    `layers <- c(${layers.map((l) => JSON.stringify(l)).join(", ")})`,
    "",
    "for (i in seq_along(files)) for (layer in layers) {",
    '  folder <- paste(c("singlet_cells", files[[i]]$group), collapse = "/")',
    "  dir.create(folder, recursive = TRUE, showWarnings = FALSE)",
    "  left <- files[[i]]$cells; after <- NULL; page <- 1",
    "  while (left > 0) {",
    '    body <- c(files[[i]]$body, list(max_cells = min(10000, left), modality = layer, format = "mtx"))',
    "    if (!is.null(after)) body$after <- after",
    `    resp <- httr2::request("${origin}/api/cells/export") |>`,
    "      httr2::req_auth_bearer_token(key) |>",
    '      httr2::req_body_json(body, auto_unbox = TRUE, null = "null") |>',
    '      httr2::req_perform(path = sprintf("%s/part%02d_%02d_%s.zip", folder, i, page, layer))',
    '    left <- left - as.numeric(httr2::resp_header(resp, "X-Export-Cells", "10000"))',
    '    after <- httr2::resp_header(resp, "X-Export-Draw-Next"); page <- page + 1',
    "    if (is.null(after)) break",
    "  }",
    "}",
    "",
    ...(groups.length ? ["# one SingleCellExperiment for each group", `groups <- sapply(c(${groups.map((g) => JSON.stringify(g)).join(", ")}), \\(g) singlet::read_cells(file.path("singlet_cells", g)), simplify = FALSE)`] : ['sce <- singlet::read_cells("singlet_cells")']),
  ].join("\n");
}
