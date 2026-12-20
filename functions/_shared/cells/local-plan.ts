/**
 * What a cell search hands out now: a plan, not cells (owner decision 2026-12-19). The server counts (cheap) and names the samples and
 * studies that hold the matching cells; the user's own computer downloads those samples whole (free) and keeps the matching cells with
 * the Python or R package, or an assistant runs that code. The code comes from ../local-code.ts, the module the site's pages share
 * (src/lib/local-plan.ts), so the site and the MCP tools write the same script.
 *
 * Only cell-level fields become code (cell type, sex, ancestry, UMIs, genes); sample- and study-level fields are settled by which
 * samples are named. A cell-level condition the code cannot express (an OR or NOT around cell fields, an exact term) is returned in
 * `notes` as the filter itself, so the assistant applies it to the obs columns.
 */
import { CORS_HEADERS } from "../cors";
import type { AppEnv, WaitUntil } from "../env";
import { siteOrigin } from "../channel";
import { fmt } from "../mcp-core";
import { LIMITS } from "../product-limits";
import { isSignedIn, type Identity } from "../identity";
import { assistantPrompt, BYTES_PER_CELL, filterWords, planFile, pythonCode, rCode, sizeText, type CellFilter, type LocalPlan } from "../local-code";
import type { CellIndex } from "./atlas-index";
import { fieldDef } from "./fields";
import { assertQuestionUnderstood, loadInputs, type ParsedRequest } from "./http";
import { parseCellQuestion } from "./nl";
import { canonicalWhere, leavesOf, resolveLeaf, runCellQuery, type CellSearchResult, type Expr, type Leaf } from "./query";
import type { SampleFacts } from "./sample-facts";

export const DOCS_DOWNLOADS = "https://singlet.bio/docs#downloads";

const isLeaf = (e: Expr): e is Leaf => typeof (e as Leaf).field === "string";
const cellLevel = (l: Leaf) => fieldDef(l.field)?.level === "cell";
const holdsCell = (e: Expr) => leavesOf(e).some(cellLevel);

/** The cell-level part of a filter as the packages' per-cell columns see it, and the conditions it could not express. */
export function cellFilterOf(where: Expr | null, idx: CellIndex, facts: SampleFacts): { filter: CellFilter; notes: string[] } {
  const f: CellFilter = { typesIn: [], typesOut: [], typesNone: false, sex: null, ancestry: null, umi: null, genes: null };
  const notes: string[] = [];
  const conj: Expr[] = [];
  const flat = (e: Expr) => ("and" in e ? e.and.forEach(flat) : conj.push(e));
  if (where) flat(where);
  const left = (e: Expr, why: string) => notes.push(`${why}: ${canonicalWhere(e)}`);
  for (const e of conj) {
    if (!holdsCell(e)) continue;
    if (!isLeaf(e)) {
      left(e, "Also keep only cells matching (an OR or NOT around cell-level fields; filter the obs columns)");
      continue;
    }
    const l = e;
    switch (l.field) {
      case "cell_type": {
        const r = resolveLeaf(l, idx, facts);
        const ids = [...new Set(r.values.flatMap((v) => v.ids))].filter((id) => id.startsWith("CL:"));
        if (l.exact || f.typesIn.length || ids.length !== new Set(r.values.flatMap((v) => v.ids)).size || !ids.length) left(l, "Also keep only cells matching (cell type the code cannot express; filter cell_type_ontology_term_id)");
        else f.typesIn = ids.map((id) => ({ id, label: idx.terms[id] ?? id }));
        break;
      }
      case "sex": {
        const vals = (l.any ?? []).map((v) => ({ "pato:0000383": "female", "pato:0000384": "male" })[v.toLowerCase()] ?? v.toLowerCase());
        f.sex = { values: vals.filter((v) => v !== "unknown"), none: vals.includes("unknown") };
        break;
      }
      case "ancestry": {
        const r = resolveLeaf(l, idx, facts);
        f.ancestry = { values: [...r.covered].sort().map((id) => ({ id, label: idx.terms[id] ?? id })), none: (l.any ?? []).some((v) => v.toLowerCase() === "unknown") };
        break;
      }
      case "n_umi":
        f.umi = [l.min ?? 0, l.max ?? 1e12];
        break;
      case "n_genes":
        f.genes = [l.min ?? 0, l.max ?? 1e12];
        break;
      default:
        left(l, "Also keep only cells matching");
    }
  }
  // without a cell type filter every cell passes, called or not
  f.typesNone = f.typesIn.length ? false : true;
  return { filter: f, notes };
}

export interface LocalAnswer {
  plan: LocalPlan;
  notes: string[];
  modalities: string[];
  /** a body for the tool's structuredContent and the retired routes' 410 */
  body: Record<string, unknown>;
  python: string;
  r: string;
  assistant_prompt: string;
}

/** The samples and studies that hold the cells a search matched, within the day's study cap, and the code that filters them locally. */
export function localPlanFor(o: {
  where: Expr | null;
  result: CellSearchResult;
  idx: CellIndex;
  facts: SampleFacts;
  identity: Identity;
  modalities?: string[] | null;
  question?: string | null;
}): LocalAnswer {
  const { result, facts } = o;
  const cap = isSignedIn(o.identity) ? LIMITS.studiesPerDay.signedIn : LIMITS.studiesPerDay.signedOut;
  const per = result.perSample;
  const byStudy = new Map<string, { cells: number; whole: number; samples: number[] }>();
  for (let i = 0; i < facts.n; i++) {
    if (!(per[i] > 0)) continue;
    const e = byStudy.get(facts.gse[i]) ?? { cells: 0, whole: 0, samples: [] };
    e.cells += per[i];
    e.whole += facts.called[i] ?? per[i];
    e.samples.push(i);
    byStudy.set(facts.gse[i], e);
  }
  const ranked = [...byStudy.entries()].sort((a, b) => b[1].cells - a[1].cells || (a[0] < b[0] ? -1 : 1));
  const taken = ranked.slice(0, cap);
  const left = ranked.slice(cap);
  const { filter, notes } = cellFilterOf(o.where, o.idx, facts);
  const idxs = taken.flatMap(([, e]) => e.samples);
  const samples = idxs.map((i) => facts.gsm[i]).sort();
  const studies = taken.map(([gse, e]) => ({ gse, cells: Math.round(e.cells), samples: e.samples.length, bytes: Math.round(e.whole * BYTES_PER_CELL) }));
  const cells = studies.reduce((a, s) => a + s.cells, 0);
  const plan: LocalPlan = {
    groups: [{ name: null, slug: null, samples, cells, filter }],
    studies,
    samples,
    cells,
    bytes: studies.reduce((a, s) => a + s.bytes, 0),
    over: { studies: left.length, cells: Math.round(left.reduce((a, [, e]) => a + e.cells, 0)) },
    cap,
    of: ranked.length,
  };
  const co = { modalities: o.modalities?.length ? o.modalities : ["counts"] };
  const python = pythonCode(plan, co);
  const r = rCode(plan, co);
  const prompt = assistantPrompt(plan, co, o.question ?? null);
  const body = {
    plan: {
      studies: studies.map((s) => ({ gse_id: s.gse, samples: s.samples, cells: s.cells, bytes: s.bytes })),
      samples: samples.map((gsm) => ({ gsm_id: gsm, gse_id: facts.gse[facts.index.get(gsm) ?? 0], cells: Math.round(per[facts.index.get(gsm) ?? 0]) })),
      matching_cells: cells,
      estimated_bytes: plan.bytes,
      estimated_size: sizeText(plan.bytes),
      studies_matching: plan.of,
      study_cap: cap,
      over_cap: plan.over,
      cap_note: `A person can load ${fmt(LIMITS.studiesPerDay.signedOut)} studies a day without an account, or ${fmt(LIMITS.studiesPerDay.signedIn)} with a free account (the packages read its API key from SINGLET_API_KEY).${plan.over.studies ? ` ${fmt(plan.over.studies)} more studies match (${fmt(plan.over.cells)} cells) beyond the ${fmt(cap)} with the most matching cells; narrow the filter or load them on another day.` : ""}`,
      keep: filterWords(filter),
      notes,
      modalities: co.modalities,
    },
    python,
    r,
    // the assistant reading this is the one that runs the code: no prompt for it, and the sample list is not repeated in a plan file
    docs: DOCS_DOWNLOADS,
  };
  return { plan, notes, modalities: co.modalities, body, python, r, assistant_prompt: prompt };
}

/** The text of a plan answer: what holds the cells, the cap, and the code to run, for clients that pass only text to the model. */
export function localPlanText(a: LocalAnswer): string {
  const p = a.plan;
  const L: string[] = [];
  L.push(`The server no longer sends cells. ${fmt(p.cells)} matching cells sit in ${fmt(p.samples.length)} samples of ${fmt(p.studies.length)} ${p.studies.length === 1 ? "study" : "studies"} (about ${sizeText(p.bytes)}). Whole samples download free from data.singlet.bio; run the code below on the user's computer to download them and keep the matching cells. Run it for the user if you can run code.`);
  if (p.over.studies) L.push(`A person can load ${fmt(p.cap)} studies a day (${fmt(LIMITS.studiesPerDay.signedOut)} without an account, ${fmt(LIMITS.studiesPerDay.signedIn)} with one). ${fmt(p.of)} studies match; this plan holds the ${fmt(p.cap)} with the most matching cells and leaves out ${fmt(p.over.studies)} (${fmt(p.over.cells)} cells).`);
  else L.push(`Free: ${fmt(LIMITS.studiesPerDay.signedOut)} studies a day without an account, ${fmt(LIMITS.studiesPerDay.signedIn)} with one.`);
  L.push("", "Studies (most matching cells first): gse_id, matching cells, samples");
  for (const s of p.studies.slice(0, 30)) L.push(`${s.gse}\t${fmt(s.cells)}\t${s.samples}`);
  if (p.studies.length > 30) L.push(`... ${p.studies.length - 30} more studies (structuredContent.plan.studies).`);
  for (const n of a.notes) L.push("", n);
  L.push("", "Python (pip install -U singlet):", a.python, "", "R:", a.r, "", `More: ${DOCS_DOWNLOADS}`);
  return L.join("\n");
}

/** The plan for a parsed cell request (the filter or the question), or null when no cell matches. Counts only: no cell is read. */
export async function planForRequest(env: AppEnv, identity: Identity, waitUntil: WaitUntil, p: ParsedRequest): Promise<LocalAnswer | null> {
  const inputs = await loadInputs(env, waitUntil);
  let where = p.query.where;
  if (p.q) {
    // the vocabulary reads the question (no model call)
    const nl = parseCellQuestion(p.q, inputs.idx, inputs.facts);
    assertQuestionUnderstood(p.q, nl, !!p.query.where);
    where = nl.where && where ? { and: [nl.where, where] } : (nl.where ?? where);
  }
  const result = runCellQuery({ ...p.query, where, offset: 0 }, inputs.idx, inputs.facts);
  if (!result.totals.cells) return null;
  return localPlanFor({ where, result, idx: inputs.idx, facts: inputs.facts, identity, modalities: p.modalities, question: p.q });
}

/**
 * 410 for the routes that used to decode or gather cells for a caller. With a filter the body carries the plan (the samples to load and
 * the code that filters them locally); without one, a pointer to the docs.
 */
export async function retiredResponse(env: AppEnv, identity: Identity, waitUntil: WaitUntil, p: ParsedRequest | null, route: string): Promise<Response> {
  const message = `${route} no longer sends cells. Download whole samples (free) and filter on your own computer with the singlet package (Python: singlet.load, R: singlet::singlet_load), or ask Claude or Codex to run that code. ${DOCS_DOWNLOADS}`;
  let plan: Record<string, unknown> = { docs: DOCS_DOWNLOADS };
  if (p && (p.query.where || p.q)) {
    try {
      const ans = await planForRequest(env, identity, waitUntil, p);
      if (ans) plan = ans.body;
    } catch {
      /* the pointer to the docs stands */
    }
  }
  return new Response(JSON.stringify({ error: "retired", message, plan }), { status: 410, headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
