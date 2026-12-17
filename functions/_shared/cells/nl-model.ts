/**
 * The model step of a cell question: only for words the vocabulary (./nl.ts) could not place, and only when the caller allows it (ai=1).
 *
 * The model is asked which field each left-over word names and the standard name of the term ("kids" -> development_stage "child",
 * "gut" -> tissue "intestine"). It never gives an id: each name it returns is read back through the same dictionary the vocabulary uses
 * (labels and synonyms of the terms the atlas holds), and kept only when it reads as a term of the field the model named. A name the
 * atlas does not hold reads as nothing, and its word stays shown as not used. So the model can only choose among real terms.
 *
 * Cost and caching: one call per question with words left over, about 400 input tokens (system prompt 1,000 characters, schema 500,
 * the question and its words) and 60 output tokens. On Llama 4 Scout ($0.27 / $0.85 per million) that is about $0.00016 a call; on
 * Claude Haiku 4.5 ($1 / $5) about $0.0007. Calls are metered and capped like every AI call (ai-metered.ts) and count against the
 * caller's daily AI searches (quota.ts). The model's picks (not ids) are cached by the left-over words and INTERPRET_RULES_VERSION: an
 * hour at the edge, 30 days in D1 `interpret_cache` (key prefix "cells|"), so a repeated question costs a cache read, not a call.
 */
import { aiConfigured, modelLabel } from "../ai";
import { runMeteredJson } from "../ai-metered";
import type { AppEnv, WaitUntil } from "../env";
import type { Identity } from "../identity";
import { INTERPRET_RULES_VERSION, type InterpretEnv } from "../interpret";
import { consume, quotaMessage, SIGN_IN_FOR_AI } from "../quota";
import type { CellIndex } from "./atlas-index";
import { readSpan, STOP, type Reading } from "./nl";
import type { SampleFacts } from "./sample-facts";
import { EXPRESSION_WORDS, SPECIES_WORDS } from "../cell-reading-rules";

/** The fields a left-over word may be read as. */
export const MODEL_FIELDS = ["tissue", "disease", "cell_type", "development_stage", "sex", "ancestry", "assay", "sample_source", "suspension_type", "perturbation_agent", "perturbation_role"] as const;

export const CELL_WORDS_SYSTEM = `You read the words a vocabulary could not place in a question about human single-cell RNA-seq data.
For each word or short phrase that names one of these fields, give the field and the standard name of the term:
tissue (an UBERON anatomy name, e.g. "intestine"), disease (a MONDO disease name, e.g. "type 2 diabetes mellitus"),
cell_type (a Cell Ontology name, e.g. "regulatory T cell"), development_stage (e.g. "child", "adult", "fetal stage"),
sex ("female" or "male"), ancestry (e.g. "European", "African"), assay (e.g. "10x multiome"),
sample_source ("tissue", "organoid", "cell line", "xenograft", "primary cell culture"), suspension_type ("cell" or "nucleus"),
perturbation_agent (a drug, cytokine or gene name), perturbation_role ("untreated control", "vehicle control", "mock control", "wild-type control").
Set negated when the question excludes it. Leave out words that name none of these (counts, genes asked for by expression, species,
places, people). Never give an ontology id. Use only the words given.`;

export const CELL_WORDS_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["picks"],
  properties: {
    picks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["word", "field", "term", "negated"],
        properties: { word: { type: "string" }, field: { type: "string", enum: [...MODEL_FIELDS] }, term: { type: "string" }, negated: { type: "boolean" } },
      },
    },
  },
};

export interface ModelPick {
  word: string;
  field: string;
  term: string;
  negated: boolean;
}

/**
 * Words worth a model call: not short, no digits (numbers, gene symbols such as CD3E or MKI67, which are not filters), not a species or an
 * expression word, not a word of the question's own grammar (those are explained already).
 */
export function wordsForModel(unparsed: string[]): string[] {
  const words = unparsed.flatMap((w) => w.toLowerCase().split(/\s+/)).map((w) => w.replace(/['’]+$/, ""));
  return [...new Set(words.filter((w) => w.length > 2 && !/\d/.test(w) && !SPECIES_WORDS[w] && !EXPRESSION_WORDS.has(w) && !STOP.has(w) && !GRAMMAR.has(w)))];
}
const GRAMMAR = new Set(["more", "than", "less", "over", "under", "per", "few", "several", "many", "some", "most", "only"]);

export function cellWordsPrompt(q: string, words: string[]): string {
  return `Question: ${q}\nWords left: ${words.join(", ")}`;
}

/** The model's reply, checked: known fields, words of the question, short names. */
export function coercePicks(raw: unknown, words: string[]): ModelPick[] {
  const list = (raw as { picks?: unknown })?.picks;
  if (!Array.isArray(list)) return [];
  const allowed = new Set(words.map((w) => w.toLowerCase()));
  return list
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p) => ({ word: String(p.word ?? "").toLowerCase().trim(), field: String(p.field ?? ""), term: String(p.term ?? "").trim(), negated: p.negated === true }))
    .filter((p) => (MODEL_FIELDS as readonly string[]).includes(p.field) && p.term.length > 1 && p.term.length < 80 && !/[A-Za-z]+[:_]\d{3,}/.test(p.term) && p.word.split(/\s+/).every((w) => allowed.has(w)))
    .slice(0, 8);
}

/** Picks to readings, through the vocabulary: a name that does not read as a term of the field the model named is dropped. */
export function resolvePicks(picks: ModelPick[], idx: CellIndex, facts: SampleFacts): { readings: Reading[]; placed: string[] } {
  const readings: Reading[] = [];
  const placed: string[] = [];
  for (const p of picks) {
    const r = readSpan(p.term, idx, facts).readings.find((x) => x.field === p.field && !x.negated && x.values.length);
    if (!r) continue;
    readings.push({ ...r, text: p.word, negated: p.negated, corrected: undefined });
    placed.push(...p.word.split(/\s+/));
  }
  return { readings, placed };
}

// ── cache ───────────────────────────────────────────────────────────────────

const CACHE_URL = "https://singlet.bio/__internal/cell-words";
const EDGE_TTL = 3600;
const D1_MAX_AGE_MS = 30 * 86_400_000;
const keyOf = (words: string[]) => `cells|${[...words].map((w) => w.toLowerCase()).sort().join(" ")}`;
const edgeKey = (k: string) => `${CACHE_URL}?v=${encodeURIComponent(INTERPRET_RULES_VERSION)}&q=${encodeURIComponent(k)}`;
const edge = (): Cache | null => {
  try {
    return (caches as unknown as { default?: Cache }).default ?? null;
  } catch {
    return null;
  }
};

async function cached(db: D1Database, k: string): Promise<{ picks: unknown; model: string | null } | null> {
  const c = edge();
  try {
    const hit = c && (await c.match(edgeKey(k)));
    if (hit) return (await hit.json()) as { picks: unknown; model: string | null };
  } catch {
    /* D1 next */
  }
  try {
    const row = await db
      .prepare(`SELECT model, json FROM interpret_cache WHERE qnorm = ?1 AND rules_version = ?2 AND created_at > ?3`)
      .bind(k, INTERPRET_RULES_VERSION, new Date(Date.now() - D1_MAX_AGE_MS).toISOString())
      .first<{ model: string | null; json: string }>();
    return row ? { picks: JSON.parse(row.json), model: row.model } : null;
  } catch {
    return null;
  }
}

function store(db: D1Database, waitUntil: WaitUntil, k: string, picks: ModelPick[], model: string | null): void {
  waitUntil(
    db
      .prepare(`INSERT OR REPLACE INTO interpret_cache (qnorm, rules_version, model, json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(k, INTERPRET_RULES_VERSION, model, JSON.stringify({ picks }), new Date().toISOString())
      .run()
      .catch(() => undefined),
  );
  const c = edge();
  if (c) waitUntil(c.put(edgeKey(k), new Response(JSON.stringify({ picks: { picks }, model }), { headers: { "Cache-Control": `public, max-age=${EDGE_TTL}` } })).catch(() => undefined));
}

export interface ModelOutcome {
  readings: Reading[];
  placed: string[];
  source: "cache" | "model" | "none";
  model?: string;
  note?: string;
  /** the model was wanted and failed or was refused: do not cache the answer */
  degraded: boolean;
}

/** Read the left-over words with the model (cached, metered, quota-checked). Never throws: on any trouble the words stay unplaced. */
export async function readWordsWithModel(env: AppEnv, identity: Identity, waitUntil: WaitUntil, q: string, words: string[], idx: CellIndex, facts: SampleFacts): Promise<ModelOutcome> {
  const none: ModelOutcome = { readings: [], placed: [], source: "none", degraded: false };
  if (!words.length) return none;
  const k = keyOf(words);
  const hit = await cached(env.DB, k);
  if (hit) return { ...resolvePicks(coercePicks(hit.picks, words), idx, facts), source: "cache", ...(hit.model ? { model: hit.model } : {}), degraded: false };
  const ienv = env as unknown as InterpretEnv;
  if (!aiConfigured(ienv)) return none;
  if (identity.kind === "anonymous" && identity.sandbox === false) return { ...none, note: SIGN_IN_FOR_AI, degraded: true };
  const quota = await consume(env.DB, ienv, identity, "search");
  if (quota.exceeded) return { ...none, note: quotaMessage(ienv, quota, "AI searches"), degraded: true };
  try {
    const m = await runMeteredJson(ienv, identity, { system: CELL_WORDS_SYSTEM, user: cellWordsPrompt(q, words), schema: CELL_WORDS_SCHEMA, maxTokens: 300, timeoutMs: 8000 }, waitUntil);
    if (!m.ok) return { ...none, note: (m as { message: string }).message, degraded: true };
    const picks = coercePicks(m.value, words);
    const model = modelLabel(ienv);
    store(env.DB, waitUntil, k, picks, model);
    return { ...resolvePicks(picks, idx, facts), source: "model", ...(model ? { model } : {}), degraded: false };
  } catch (e) {
    console.warn("[cells/nl-model] model reading failed:", String(e).slice(0, 300));
    return { ...none, degraded: true };
  }
}
