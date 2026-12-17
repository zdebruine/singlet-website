/**
 * The consistency checks of the curation benchmarks, read from the live public API. Reads only; nothing is written.
 *   node scripts/benchmarks/curation-checks.mjs [--base https://singlet.bio] [--out scripts/benchmarks/out/curation-checks.json]
 *        [--min-gate-cells 100000] [--only sorted_gate,assay,suspension,sex,ancestry] [--per-min 10]
 *
 * Each check compares two sources that already sit in the catalog, so none needs hand labels:
 *   sorted_gate   the cell type called from the reads against the population the sample's authors say they sorted (/api/cells)
 *   assay         the chemistry detected from the reads against the assay family the record states (/api/cells)
 *   suspension    the intronic-share call against the record's own words "nuclei" / "snRNA-seq" (/api/search, sample text)
 *   sex           the sex called from the reads against the donor sex the record states, per sample (/api/cells)
 *   ancestry      the genetic ancestry called from the reads against the ancestry or ethnicity the record states, per sample (/api/cells)
 * These are consistency checks, not accuracy: both sources can be wrong, and a sorted population is never pure. A disagreement does not say which
 * source is at fault. build-curation.mjs turns the output into public/data/benchmarks/curation-<axis>.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > -1 ? process.argv[i + 1] : d;
};
const BASE = arg("base", "https://singlet.bio").replace(/\/$/, "");
const OUT = arg("out", "scripts/benchmarks/out/curation-checks.json");
const MIN_GATE = Number(arg("min-gate-cells", "100000"));
const ONLY = new Set(arg("only", "sorted_gate,assay,suspension,sex,ancestry").split(","));
/** At most this many requests in flight; the API is a shared Worker. */
const POOL = 3;
/** At most this many requests started per minute (the owner's cap for anything that calls singlet.bio, retries included). */
const PER_MIN = Math.max(1, Number(arg("per-min", "10")));
const GAP_MS = Math.ceil(60_000 / PER_MIN);
let nextStart = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let inflight = 0;
const waiting = [];
async function slot() {
  if (inflight >= POOL) await new Promise((r) => waiting.push(r));
  inflight++;
  // space request starts GAP_MS apart, whatever the pool allows
  const now = Date.now();
  const at = Math.max(now, nextStart);
  nextStart = at + GAP_MS;
  if (at > now) await sleep(at - now);
}
function release() {
  inflight--;
  waiting.shift()?.();
}

/** GET a JSON endpoint, retrying on a non-JSON body or a 5xx (the Worker answers 1101 or "unavailable" under load). */
async function getJson(path, params = {}) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  let last = "";
  for (let attempt = 1; attempt <= 8; attempt++) {
    await slot();
    try {
      const res = await fetch(u, { headers: { accept: "application/json", "user-agent": "singlet-curation-checks" } });
      const text = await res.text();
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new Error(`${res.status} ${u.pathname}${u.search}: ${text.slice(0, 200)}`);
      if (res.ok) {
        try {
          const j = JSON.parse(text);
          if (j && !(j.error === "unavailable")) return j;
          last = String(j?.error);
        } catch {
          last = text.slice(0, 60);
        }
      } else last = `${res.status}`;
    } catch (e) {
      if (String(e.message).match(/^4\d\d /)) throw e;
      last = String(e.message);
    } finally {
      release();
    }
    await sleep(2500 * attempt);
  }
  throw new Error(`gave up on ${u.pathname}${u.search}: ${last}`);
}

const cellsQ = (p) => getJson("/api/cells", p);
const totalsOf = async (p) => (await cellsQ({ limit: 1, ...p })).totals;

/** Every sample matching a query, with the cells that match, paged by `offset` (samples are listed most cells first). */
async function allSamples(p) {
  const out = [];
  for (let offset = 0; ; offset += 500) {
    const r = await cellsQ({ limit: 500, offset, ...p });
    out.push(...r.samples);
    if (r.samples.length < 500 || out.length >= r.totals.samples) return { samples: out, totals: r.totals };
    if (offset >= 99_500) return { samples: out, totals: r.totals, truncated: true };
  }
}

const pct = (a, b) => (b > 0 ? a / b : null);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ── 1. sorted gate against the called cell type ─────────────────────────────────────────────────────────
const CL_ROOT = "CL:0000000";
const CL_CULTURED = "CL:0000010";
/** Gates that are a mixture by definition: a sort of "PBMC" is not a claim about one cell type. */
const COMPOSITE = new Set(["CL:2000001", "CL:0010004", "CL:0002092"]);

async function sortedGate(base) {
  const gates = (base.facets.sorted_cell_type ?? []).filter((f) => f.id);
  const rows = [];
  for (const g of gates) {
    const gate = await totalsOf({ sorted_cell_type: g.id });
    if (gate.cells < MIN_GATE) continue;
    const [same, called, cultured] = await Promise.all([
      totalsOf({ sorted_cell_type: g.id, cell_type: g.id }),
      totalsOf({ sorted_cell_type: g.id, cell_type: CL_ROOT }),
      totalsOf({ sorted_cell_type: g.id, cell_type: CL_CULTURED }),
    ]);
    // per sample: the share of each sample's cells called the sorted type or finer; the cell-weighted number is dominated by a few large studies
    let sampleStats = null;
    if (gate.samples <= 3000) {
      const [gs, ss] = await Promise.all([allSamples({ sorted_cell_type: g.id }), allSamples({ sorted_cell_type: g.id, cell_type: g.id })]);
      const hit = new Map(ss.samples.map((s) => [s.gsm_id, s.cells]));
      const shares = gs.samples.map((s) => (hit.get(s.gsm_id) ?? 0) / s.cells);
      sampleStats = {
        n_samples: shares.length,
        median_share: median(shares),
        share_of_samples_at_least_half: pct(shares.filter((x) => x >= 0.5).length, shares.length),
        share_of_samples_at_zero: pct(shares.filter((x) => x === 0).length, shares.length),
        truncated: !!(gs.truncated || ss.truncated),
      };
    }
    rows.push({
      gate: g.id,
      label: g.label,
      composite: COMPOSITE.has(g.id),
      cells: gate.cells,
      samples: gate.samples,
      studies: gate.studies,
      same_or_finer_cells: same.cells,
      agreement: pct(same.cells, gate.cells),
      called_any_cells: called.cells,
      agreement_among_called: pct(same.cells, called.cells),
      cultured_cells: cultured.cells,
      cultured_share: pct(cultured.cells, gate.cells),
      per_sample: sampleStats,
    });
  }
  rows.sort((a, b) => b.cells - a.cells);
  const headline = ["CL:0000084", "CL:0000738", "CL:0002248"].map((id) => rows.find((r) => r.gate === id) ?? null);
  return {
    method:
      "For each sorted_cell_type term with at least " + MIN_GATE.toLocaleString("en") + " cells in samples that state it (a term matches its descendants), the cells of those samples " +
      "called that term or a descendant (cell_type = the term), over all their cells. 'Called' excludes cells with no type. Gates are nested, so rows overlap and are not summed.",
    gates_considered: gates.length,
    gates_reported: rows.length,
    rows,
    headline: headline.filter(Boolean).map((r) => r.gate),
  };
}

// ── 2. assay stated against assay detected ───────────────────────────────────────────────────────────────
/** The detected assay's family; labels in the facet are EFO terms. */
const FAMILY_OF_EFO = {
  "EFO:0009922": "10x 3'",
  "EFO:0009899": "10x 3'",
  "EFO:0022604": "10x 3'",
  "EFO:0009900": "10x 5'",
  "EFO:0022605": "10x 5'",
  "EFO:0030004": "10x 5'",
  "EFO:0030059": "10x multiome",
  "EFO:0010961": "Spatial",
};

async function assay(base) {
  // EFO:0030004 (10x 5' transcription profiling) is the parent of the other 5' terms and the filter matches descendants, so it would count
  // their cells twice; the 3,910 cells filed directly under it are left out of the table.
  const detected = base.facets.assay.filter((f) => f.id !== "EFO:0030004").map((f) => ({ id: f.id, label: f.label ?? f.value }));
  const stated = base.facets.assay_stated.map((f) => f.value);
  const cells = [];
  for (const s of stated) {
    for (const d of detected) {
      const t = await totalsOf({ assay_stated: s, assay: d.id });
      if (t.cells) cells.push({ stated: s, detected: d.id, detected_label: d.label, detected_family: FAMILY_OF_EFO[d.id] ?? null, cells: t.cells, samples: t.samples, studies: t.studies });
    }
  }
  // comparable: the record names a family the reads can be placed in. "10x (version unconfirmed)" and "Unknown" state nothing to compare.
  const comparable = cells.filter((c) => ["10x 3'", "10x 5'", "Spatial"].includes(c.stated));
  const agree = comparable.filter((c) => c.detected_family === c.stated);
  const sum = (xs, k) => xs.reduce((a, c) => a + c[k], 0);
  const notComparable = cells.filter((c) => !["10x 3'", "10x 5'", "Spatial"].includes(c.stated));
  return {
    method:
      "The detected assay (EFO term of the chemistry found in the reads) placed in its family (10x 3', 10x 5', multiome, Visium) against assay_stated, the family " +
      "on the sample's catalog record. Compared only where the record names a family; 'Unknown' and '10x (version unconfirmed)' state nothing to compare. Version differences " +
      "(v2 against v3) cannot be seen because the stated value is a family.",
    cross_tab: cells,
    comparable_cells: sum(comparable, "cells"),
    comparable_samples: sum(comparable, "samples"),
    agree_cells: sum(agree, "cells"),
    agree_samples: sum(agree, "samples"),
    disagree_cells: sum(comparable, "cells") - sum(agree, "cells"),
    disagree_samples: sum(comparable, "samples") - sum(agree, "samples"),
    disagreement_rate_cells: pct(sum(comparable, "cells") - sum(agree, "cells"), sum(comparable, "cells")),
    disagreement_rate_samples: pct(sum(comparable, "samples") - sum(agree, "samples"), sum(comparable, "samples")),
    not_comparable_cells: sum(notComparable, "cells"),
    not_comparable: notComparable.map((c) => ({ stated: c.stated, detected: c.detected_family, cells: c.cells, samples: c.samples })),
    independence:
      "Not independent. In the catalog code (functions/_shared/beta-catalog.ts, catalog-refresh.ts) gsm.protocol is overwritten with the detected chemistry (sample_qc.protocol) " +
      "and assay_family is grouped from gsm.protocol once, then never rewritten. So assay_stated is mostly the detected chemistry in family form, and the residual " +
      "disagreement measures stale or older values, not the authors' words.",
  };
}

// ── 3. suspension text against the intronic-share call ──────────────────────────────────────────────────
/** The words build.py (scripts/ontology-fields) reads as "the record says nuclei". */
const NUC_TEXT = /\bnuclei\b|\bsnrna|single[- ]nucle(us|i)|\bsn-?seq\b|\bnucleus\b/i;
const NOT_NUC = /mononuclear|nucleated/i;

async function searchAll(extra) {
  const rows = [];
  for (let page = 1; ; page++) {
    const r = await getJson("/api/search", { level: "gsm", limit: 200, page, sort: "accession", ...extra });
    rows.push(...r.data);
    if (r.data.length < 200 || rows.length >= r.total) return { rows, total: r.total };
  }
}

async function suspension() {
  const [all, nucleus, cell, na] = await Promise.all([
    searchAll({}),
    searchAll({ suspension_type: "nucleus" }),
    searchAll({ suspension_type: "cell" }),
    searchAll({ suspension_type: "na" }),
  ]);
  const call = new Map();
  for (const [name, set] of [["nucleus", nucleus], ["cell", cell], ["na", na]]) for (const r of set.rows) call.set(r.gsm_id, name);
  const tally = () => ({ nucleus: [0, 0], cell: [0, 0], na: [0, 0], not_called: [0, 0] });
  const said = tally();
  const unsaid = tally();
  for (const r of all.rows) {
    const text = [r.title, r.source, JSON.stringify(r.characteristics ?? {})].join(" ");
    const says = NUC_TEXT.test(text) && !NOT_NUC.test(text);
    const k = call.get(r.gsm_id) ?? "not_called";
    const t = (says ? said : unsaid)[k];
    t[0] += 1;
    t[1] += Number(r.n_cells ?? 0);
  }
  const fold = (t) => Object.fromEntries(Object.entries(t).map(([k, [samples, cells]]) => [k, { samples, cells }]));
  const n = (t) => Object.values(t).reduce((a, [s]) => a + s, 0);
  const nc = (t) => Object.values(t).reduce((a, [, c]) => a + c, 0);
  const saidN = n(said);
  return {
    method:
      "Every served sample listed by /api/search (level gsm), its title, source name and characteristics read for the words the pipeline itself reads as 'nuclei' " +
      "(nuclei, snRNA, single nucleus, snSeq; not mononuclear or nucleated), against its suspension_type call. By the rule in scripts/ontology-fields/build.py, " +
      "a sample whose text says nuclei is never called 'cell': where the reads sit clearly below the nuclei range the call is withheld instead. So the disagreement " +
      "shows up as 'not called', and the call 'agrees' where it is nucleus.",
    universe_samples: all.rows.length,
    text_says_nuclei: { samples: saidN, cells: nc(said), called: fold(said) },
    text_silent: { samples: n(unsaid), cells: nc(unsaid), called: fold(unsaid) },
    agreement_samples: pct(said.nucleus[0], saidN),
    agreement_cells: pct(said.nucleus[1], nc(said)),
    withheld_samples: pct(said.not_called[0], saidN),
    withheld_cells: pct(said.not_called[1], nc(said)),
    called_cell_where_text_says_nuclei_samples: said.cell[0],
    independence:
      "Partly independent. The reads decide the call outside the middle band; the record's words only settle a sample in the middle band and raise confidence at the extremes. " +
      "Where the text settled the call, agreement is by construction; the informative figure is the share of text-says-nuclei samples whose reads were clearly intronic-poor (not called).",
  };
}

// ── 4. sex stated against sex called ────────────────────────────────────────────────────────────────────
const FEMALE = "PATO:0000383";
const MALE = "PATO:0000384";
/** A sample counts as one sex when at least this share of its sexed cells are called that sex. */
const DECISIVE = 0.9;
/** Fewer sexed cells than this and a majority means little. */
const MIN_SEXED = 50;

async function sex() {
  const stated = new Map();
  for (const [name, id] of [["female", FEMALE], ["male", MALE]]) {
    const { samples, truncated } = await allSamples({ donor_sex: id });
    for (const s of samples) stated.set(s.gsm_id, { stated: name, gse_id: s.gse_id, cells: s.cells, called: { female: 0, male: 0 } });
    if (truncated) throw new Error("sample list truncated");
  }
  for (const [stName, stId] of [["female", FEMALE], ["male", MALE]]) {
    for (const [callName, callId] of [["female", FEMALE], ["male", MALE]]) {
      const { samples } = await allSamples({ donor_sex: stId, sex: callId });
      for (const s of samples) {
        const r = stated.get(s.gsm_id);
        if (r) r.called[callName] = s.cells;
      }
    }
  }
  const out = { agree: 0, disagree: 0, mixed: 0, too_few: 0 };
  const cellsOut = { agree: 0, disagree: 0, mixed: 0, too_few: 0 };
  const disagreements = [];
  const studies = new Set();
  const studiesDisagree = new Set();
  const studiesDecisive = new Set();
  let cellsAgree = 0;
  let cellsOpposite = 0;
  for (const [gsm, r] of stated) {
    const sexed = r.called.female + r.called.male;
    studies.add(r.gse_id);
    const opp = r.stated === "female" ? "male" : "female";
    cellsAgree += r.called[r.stated];
    cellsOpposite += r.called[opp];
    let k;
    if (sexed < MIN_SEXED) k = "too_few";
    else if (r.called[r.stated] / sexed >= DECISIVE) k = "agree";
    else if (r.called[opp] / sexed >= DECISIVE) k = "disagree";
    else k = "mixed";
    out[k] += 1;
    cellsOut[k] += r.cells;
    if (k === "agree" || k === "disagree") studiesDecisive.add(r.gse_id);
    if (k === "disagree") {
      studiesDisagree.add(r.gse_id);
      disagreements.push({ gsm_id: gsm, gse_id: r.gse_id, stated: r.stated, called_female: r.called.female, called_male: r.called.male, opposite_share: r.called[opp] / sexed });
    }
  }
  disagreements.sort((a, b) => b.called_female + b.called_male - (a.called_female + a.called_male));
  const decisive = out.agree + out.disagree;
  const byStudy = new Map();
  for (const d of disagreements) byStudy.set(d.gse_id, (byStudy.get(d.gse_id) ?? 0) + 1);
  return {
    method:
      "Per sample: donor_sex (the sex in the sample's GEO characteristics) against the sex called from the reads, as the majority of the sample's sexed cells. A sample " +
      `is 'agree' or 'disagree' when at least ${DECISIVE * 100}% of its sexed cells (at least ${MIN_SEXED}) are one sex, 'mixed' otherwise (pooled donors of both sexes, or a weak call). ` +
      "The unit is the sample: donor_id is recorded for only 11% of cells, so a per-donor audit is not possible on the public catalog, and a pooled sample of both sexes " +
      "legitimately reads as mixed.",
    samples_with_stated_sex: stated.size,
    studies_with_stated_sex: studies.size,
    samples: out,
    cells_in_samples: cellsOut,
    decisive_samples: decisive,
    disagreement_rate_samples: pct(out.disagree, decisive),
    studies_decisive: studiesDecisive.size,
    studies_with_a_disagreement: studiesDisagree.size,
    studies_with_a_disagreement_share: pct(studiesDisagree.size, studiesDecisive.size),
    cell_level: { called_stated_sex: cellsAgree, called_opposite_sex: cellsOpposite, opposite_rate: pct(cellsOpposite, cellsAgree + cellsOpposite) },
    disagreements: disagreements.slice(0, 200),
    disagreements_listed: Math.min(200, disagreements.length),
    top_studies_by_disagreeing_samples: [...byStudy].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([gse_id, n]) => ({ gse_id, samples: n })),
    reading:
      "A disagreement says the two sources differ, not which is wrong: the label can be a sample swap or a typo, the reads can be a wrong call, and a pooled sample can hold both sexes.",
  };
}

// ── 5. ancestry stated against ancestry called ──────────────────────────────────────────────────────────
/**
 * The continental groups the labeller calls (children of HANCESTRO:0004, functions/_shared/hancestro.ts) that agree with each ancestry a
 * record can state. A stated term not listed here (Greater Middle Eastern, Jewish Israeli, Indigenous American, ...) has no group of its
 * own in the five-population panel and is reported as not comparable rather than guessed. Admixed (HANCESTRO:0306) agrees only where the
 * stated group is itself admixed (African American, Latin American); for any other stated group it counts as neither agree nor disagree.
 */
const CALLED = ["HANCESTRO:0005", "HANCESTRO:0009", "HANCESTRO:0006", "HANCESTRO:0010", "HANCESTRO:0014", "HANCESTRO:0306"];
const ADMIXED = "HANCESTRO:0306";
const COMPATIBLE = {
  "HANCESTRO:0005": ["HANCESTRO:0005"], // European
  "HANCESTRO:0009": ["HANCESTRO:0009"], // East Asian
  "HANCESTRO:0006": ["HANCESTRO:0006"], // South Asian
  "HANCESTRO:0008": ["HANCESTRO:0009", "HANCESTRO:0006"], // Asian (unspecified): either Asian group
  "HANCESTRO:0010": ["HANCESTRO:0010"], // African
  "HANCESTRO:0016": ["HANCESTRO:0010", ADMIXED], // African American or Afro-Caribbean
  "HANCESTRO:0014": ["HANCESTRO:0014", ADMIXED], // Latin or Admixed American
};

async function ancestry(base) {
  const stated = (base.facets.donor_ancestry ?? []).filter((f) => f.id);
  const comparable = stated.filter((f) => COMPATIBLE[f.id]);
  const notComparable = stated.filter((f) => !COMPATIBLE[f.id]).map((f) => ({ stated: f.id, label: f.label, cells: f.cells, samples: f.samples ?? null }));
  const rows = new Map();
  for (const f of comparable) {
    const { samples, truncated } = await allSamples({ donor_ancestry: f.id });
    if (truncated) throw new Error("sample list truncated");
    for (const s of samples) {
      // a sample stating two ancestries (a pool) is compared on neither
      if (rows.has(s.gsm_id)) rows.get(s.gsm_id).multi = true;
      else rows.set(s.gsm_id, { stated: f.id, gse_id: s.gse_id, cells: s.cells, called: Object.fromEntries(CALLED.map((c) => [c, 0])), multi: false });
    }
    for (const c of CALLED) {
      const { samples: hit } = await allSamples({ donor_ancestry: f.id, ancestry: c });
      for (const s of hit) {
        const r = rows.get(s.gsm_id);
        if (r && r.stated === f.id) r.called[c] = s.cells;
      }
    }
  }
  const out = { agree: 0, disagree: 0, admixed_call: 0, mixed: 0, too_few: 0, multiple_stated: 0 };
  const byStated = {};
  const disagreements = [];
  const studies = new Set();
  const studiesDecisive = new Set();
  const studiesDisagree = new Set();
  for (const [gsm, r] of rows) {
    const t = (byStated[r.stated] ??= { agree: 0, disagree: 0, admixed_call: 0, mixed: 0, too_few: 0, multiple_stated: 0, called_as: {} });
    studies.add(r.gse_id);
    let k;
    const called = Object.values(r.called).reduce((a, b) => a + b, 0);
    const top = CALLED.reduce((a, c) => (r.called[c] > r.called[a] ? c : a), CALLED[0]);
    if (r.multi) k = "multiple_stated";
    else if (called < MIN_SEXED) k = "too_few";
    else if (r.called[top] / called < DECISIVE) k = "mixed";
    else if (COMPATIBLE[r.stated].includes(top)) k = "agree";
    else if (top === ADMIXED) k = "admixed_call";
    else k = "disagree";
    out[k] += 1;
    t[k] += 1;
    if (k === "agree" || k === "disagree" || k === "admixed_call") {
      t.called_as[top] = (t.called_as[top] ?? 0) + 1;
      studiesDecisive.add(r.gse_id);
    }
    if (k === "disagree") {
      studiesDisagree.add(r.gse_id);
      disagreements.push({ gsm_id: gsm, gse_id: r.gse_id, stated: r.stated, called: top, called_share: r.called[top] / called, called_cells: called });
    }
  }
  disagreements.sort((a, b) => b.called_cells - a.called_cells);
  const decisive = out.agree + out.disagree;
  const byStudy = new Map();
  for (const d of disagreements) byStudy.set(d.gse_id, (byStudy.get(d.gse_id) ?? 0) + 1);
  return {
    method:
      "Per sample: donor_ancestry (the ancestry or ethnicity in the sample's GEO characteristics, as HANCESTRO) against the genetic ancestry called from the reads " +
      `(five continental groups and admixed), as the majority of the sample's cells with a call. A sample is decisive when at least ${DECISIVE * 100}% of at least ` +
      `${MIN_SEXED} called cells share one group; it agrees when that group is compatible with the stated term (COMPATIBLE in this script), and 'admixed_call' when ` +
      "the call is admixed and the stated group is not itself admixed. Stated terms with no group in the panel are listed as not comparable. The unit is the sample: " +
      "donor ids are recorded for too few cells for a per-donor comparison, and a pool of donors legitimately reads as mixed.",
    stated_terms: stated.map((f) => ({ id: f.id, label: f.label, samples: f.samples ?? null, cells: f.cells })),
    not_comparable: notComparable,
    samples_with_stated_ancestry: rows.size,
    studies_with_stated_ancestry: studies.size,
    samples: out,
    by_stated: byStated,
    decisive_samples: decisive,
    disagreement_rate_samples: pct(out.disagree, decisive),
    admixed_call_share_of_decisive: pct(out.admixed_call, decisive + out.admixed_call),
    studies_decisive: studiesDecisive.size,
    studies_with_a_disagreement: studiesDisagree.size,
    disagreements: disagreements.slice(0, 200),
    disagreements_listed: Math.min(200, disagreements.length),
    top_studies_by_disagreeing_samples: [...byStudy].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([gse_id, n]) => ({ gse_id, samples: n })),
    reading:
      "Self-reported race or ethnicity is a social category and genetic ancestry a population-genetic one; they are expected to differ for admixed donors and for " +
      "groups the five-population panel does not separate. A disagreement says the two differ, not which is wrong: it can be a sample swap, a pooled sample, a cell " +
      "line, or a call made on too few informative sites.",
  };
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────
const fields = await getJson("/api/cells/fields");
const base = await cellsQ({ limit: 1 });
const result = {
  schema: "singlet.curation.checks",
  schema_version: "1.0.0",
  generated_at: new Date().toISOString(),
  base: BASE,
  catalog: { index_version: fields.basis?.index_version ?? null, facts_built_at: fields.basis?.facts_built_at ?? null, totals: base.totals },
  note: "Consistency checks, not accuracy. Both sources can be wrong, a sorted population is never pure, and a disagreement does not say which source is at fault.",
  checks: {},
};
const steps = { sorted_gate: () => sortedGate(base), assay: () => assay(base), suspension: () => suspension(), sex: () => sex(), ancestry: () => ancestry(base) };
// checks not run this time keep their earlier result (each carries its own generated_at), so `--only ancestry` adds one check
const earlier = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
for (const [name, prev] of Object.entries(earlier?.checks ?? {})) if (!ONLY.has(name)) result.checks[name] = { generated_at: earlier.generated_at, ...prev };
for (const [name, fn] of Object.entries(steps)) {
  if (!ONLY.has(name)) continue;
  process.stderr.write(`${name} ...\n`);
  result.checks[name] = { generated_at: result.generated_at, ...(await fn()) };
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(result, null, 1) + "\n");
process.stderr.write(`wrote ${OUT}\n`);
