import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth/AuthProvider";
import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import { Check, coverText, Copy, fmt, fmtK, FoldHead, Logo, Num, Panel, pctText, Prompt, Q, RangeHist, Row, SearchMark, TreePanel, type Fold } from "@/components/find/parts";
import { Download } from "lucide-react";
import { usePageMeta } from "@/hooks/usePageMeta";
import { apiClient } from "@/integrations/api/client";
import { useCorpusStats } from "@/components/site/kit";
import { loadAtlas } from "@/lib/atlas";
import { snapshotView, type Snapshot } from "@/lib/atlas-snapshot";
import { choiceParams, choicesFrom, hasLink, withChoices } from "@/lib/choice-link";
import { choicesWhere, describeChoices, describeFields, scoped, whereToChoices } from "@/lib/choices";
import { ABSENCE, absenceLabel, AGE_BINS, AGE_TOP, ageText, broadName, cellHist, Cube, estimateQc, exactQc, FIELDS, logBins, NONE, noChoices, relaxHints, type CellSample, type Choices, type CubeWire, type Recount, type StudyRow } from "@/lib/cube";
import { amountSteps, balancedParts, balancedReach, busy, downloadReach, runDownload, uniformParts, type DlState } from "@/lib/download";
import { offeredExamples, pickExample, type Example } from "@/lib/examples";
import { readComparison, sharedChoices } from "@/lib/question-groups";
import { aiSearches, ask, cellSample, downloads, FILE_LAYERS, FindError, fitParts, FREE_AI_SEARCHES, FREE_DOWNLOADS, LAYERS, rangeCount, recurringSides, type Comparison, type Part } from "@/lib/find-api";
import { readAmount } from "../../functions/_shared/cells/amount";
import { stageStart } from "../../functions/_shared/life-stages";
import { atlasLevels, type Level } from "@/lib/levels";
import { MCP_URL } from "@/lib/mcp-snippets";
import { promptFor } from "@/lib/prompt";
import { DAILY_CELLS, FILE_CELLS, type UniSample } from "@/lib/uniform";
import SNAPSHOT from "@/generated/atlas-snapshot.json";
import "@/styles/finder.css";

// The search page is the product. It opens on every cell of the atlas with every value of every field a checkbox: first from
// the counts made at build time (src/lib/atlas-snapshot.ts), so the page is whole at once, then from the atlas itself
// (src/lib/atlas.ts), which recounts in the browser (src/lib/cube.ts) so a click costs no request. A question is read by the API
// into a filter that only checks and unchecks boxes (src/lib/choices.ts); it stays in the box, and editing it asks again. The rail
// downloads the cells (a uniform sample of the selection, src/lib/uniform.ts), or hands an assistant with the connector a prompt
// for the same cells, or gives the same request as code.

const ASSISTANTS = [
  { key: "claude", label: "Claude", logo: "claude" as const },
  { key: "chatgpt", label: "ChatGPT", logo: "openai" as const },
  { key: "gemini", label: "Gemini", logo: "googlegemini" as const },
  { key: "cursor", label: "Cursor", logo: "cursor" as const },
];

/** The three ways to take the cells: what each gives and what it needs. */
const WAYS = [
  { key: "files", title: "Download a file", short: "Download", body: "A zip you open in Python or R: gene counts, each cell's labels and its sample's facts.", need: `Free · ${FREE_DOWNLOADS} downloads without an account` },
  { key: "ai", title: "Ask your AI assistant", short: "AI assistant", body: "Add singlet.bio to your assistant once. It then loads these cells and can analyse them with you.", need: "Free · sign in with Google or GitHub" },
  { key: "code", title: "Load in Python or R", short: "Python or R", body: "A short script that asks for these exact cells, so every run of a notebook gets the same cells.", need: "Free · an API key from your account" },
] as const;
type Way = (typeof WAYS)[number]["key"];

const READ_LINES = {
  python: { install: "pip install -U singlet", read: (f: string) => `adata = singlet.read_cells("${f}")`, note: "AnnData, with every cell's labels and sample facts in .obs" },
  r: { install: 'remotes::install_github("Singlet-Bio/singlet", subdir = "r")', read: (f: string) => `sce <- singlet::read_cells("${f}")`, note: 'SingleCellExperiment; as = "seurat" for Seurat' },
};

/** Above this many samples the UMI and gene histograms are not drawn (the cell index would scan too much for a click). */
const MAX_SCAN_SAMPLES = 1500;
/** The longest question the API reads. */
const MAX_Q = 500;

const snapshot = SNAPSHOT as unknown as Snapshot;
const EXAMPLES = offeredExamples(snapshot.examples);
const LAST_TRY = "singlet:try:last";

/** Calls with some, not all, of the types under them checked: opened, so the visitor sees what a question picked. */
function partialCalls(cube: Cube, c: Choices): Set<number> {
  const out = c.out.cell_type ?? new Set<number>();
  const n = cube.w.cell_types.length;
  const on = new Int32Array(n);
  const all = new Int32Array(n);
  const post: number[] = [];
  const walk = (k: number) => {
    for (const ch of cube.ctKids.get(k) ?? []) walk(ch);
    if (k >= 0) post.push(k);
  };
  walk(-1);
  for (const k of post) {
    all[k] += 1;
    if (!out.has(k)) on[k] += 1;
    const p = cube.ctParent[k];
    if (p >= 0) {
      all[p] += all[k];
      on[p] += on[k];
    }
  }
  const s = new Set<number>();
  for (let k = 0; k < n; k++) if (on[k] > 0 && on[k] < all[k]) s.add(k);
  return s;
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const hasChoices = (c: Choices) => Object.values(c.out).some((s) => s.size) || c.studies.size > 0 || !!c.keep || !!c.age || !!c.year || !!c.noAge || c.low || !!c.umi || !!c.genes;

/** A question that asks for even shares ("50,000 balanced macrophages"). */
const BALANCED = /\b(balanced?|evenly|equally)\b/i;
const NO_KEYS: ReadonlySet<number> = new Set();

const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** One field's missing cells, said as what they are: "70M cells have no tissue stated and are excluded." */
function absenceSentence(field: string, title: string, cells: number): string {
  const t = title.toLowerCase();
  const kind = ABSENCE[field]?.kind;
  const n = fmtK(cells);
  if (kind === "na") return `${n} cells are ${absenceLabel(field)} and are excluded.`;
  if (kind === "uncalled") return `${n} cells have no ${t} called and are excluded.`;
  return `${n} cells have no ${t} stated and are excluded.`;
}

/** What a question set, in one short line. */
function setLine(cube: Cube, c: Choices, unplaced: string[]): string {
  const words = describeChoices(cube, c, 2);
  const head = words.length ? `Set ${words.join("; ")}.` : "Nothing in that matched a box.";
  return unplaced.length ? `${head} Not matched: ${unplaced.join("; ")}.` : head;
}

/** The matching cells of each sample in play, for the uniform sample (src/lib/uniform.ts). */
/** Every field of the column, in its usual order (all always listed; only cell type opens by default). */
const FIELD_ORDER = ["cell_type", "tissue", "tissue_general", "disease", "organism", "sex", "age", "development_stage", "donor_status", "sample_source", "perturbation", "perturbation_type", "perturbation_agent", "perturbation_role", "tumor_sample_type", "cell_line", "sorted", "ancestry", "assay", "assay_stated", "chemistry", "suspension_type", "year"];

/** Development stages keep the order of development, whatever their counts. */
const byStage = (l: Level) => stageStart(l.id, l.label);
/** The panel that holds a field: age and development stage are one panel, the age chart over the stages. */
const panelOf = (key: string) => (key === "age" ? "development_stage" : key);
const STAGE_PANEL = "Age and stage";

/**
 * The panels of the column. Age is drawn in the development stage panel. Tissue lists its values under their organs, and Assay its
 * versions under their assay, so Organ, Assay family and Chemistry say nothing more: each has a panel only while something is set in
 * it (a question or a link that names one), to show and clear it.
 */
const FOLDED_IN = new Set(["tissue_general", "assay_stated", "chemistry"]);
const inRail = (key: string, c: Choices) => key !== "age" && (!FOLDED_IN.has(key) || !!c.out[key]?.size);

/** The fields with something set in them. */
export function activeFields(c: Choices): string[] {
  return FIELD_ORDER.filter((k) => (k === "age" ? !!(c.age || c.noAge) : k === "year" ? !!c.year : (c.out[k]?.size ?? 0) > 0));
}

/** The selection's matching cells per sample, for the download planner: every sample, one sample, or one study's. */
function uniSamples(cube: Cube, rc: Recount, only?: { sample?: number; study?: number }): UniSample[] {
  const size = cube.sampleSize();
  const out: UniSample[] = [];
  const add = (i: number) => rc.perSample[i] > 0 && out.push({ gsm: cube.w.samples.gsm[i], study: cube.w.samples.study[i], organism: cube.sampleCodes.organism[i]?.[0] ?? -1, cells: rc.perSample[i], size: size[i] });
  if (only?.sample !== undefined) add(only.sample);
  else for (let i = 0; i < cube.nSamples; i++) if (only?.study === undefined || cube.w.samples.study[i] === only.study) add(i);
  return out;
}

export default function Find() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, openSignIn } = useAuth();
  const q = (params.get("q") ?? "").trim().slice(0, MAX_Q);
  const example = q ? EXAMPLES.find((e) => e.q === q) : undefined;
  // a row of /contrasts, opened here: its key and the covariates it holds fixed
  const contrast = params.get("contrast") ?? "";
  const hold = params.get("hold") ?? "";
  // an address that carries choices of its own (src/lib/choice-link.ts): they win over what the question would set
  const linked = hasLink(params);
  const address = params.toString();
  // the box holds the question asked; editing it and pressing Enter asks again
  const [text, setText] = useState(q);
  const [gate, setGate] = useState<null | "search" | "download">(null);
  useEffect(() => setText(q), [q]);
  usePageMeta({ path: q ? `/search?${new URLSearchParams({ q })}` : "/", title: q || (contrast ? "Compare cells" : "Search every cell") });

  // a suggestion picked at random on each visit (never the last one shown), drawn once the page is in the browser so the
  // prerendered page and the first paint agree (the line is hidden until then)
  const [tryEx, setTryEx] = useState<Example | null>(null);
  useEffect(() => {
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_TRY);
    } catch {
      /* no storage */
    }
    const e = pickExample(EXAMPLES, last, Math.random());
    try {
      localStorage.setItem(LAST_TRY, e.q);
    } catch {
      /* no storage */
    }
    setTryEx(e);
  }, []);

  const [loaded, setLoaded] = useState(0);
  const atlasQ = useQuery({ queryKey: ["atlas"], queryFn: ({ signal }) => loadAtlas(signal, setLoaded), staleTime: Infinity, gcTime: Infinity, retry: 1 });
  const cube = useMemo(() => (atlasQ.data ? new Cube(atlasQ.data.atlas as unknown as CubeWire) : null), [atlasQ.data]);
  const readQ = useQuery({
    queryKey: ["read", q],
    queryFn: ({ signal }) => ask({ q, ai: true, cube: false }, signal),
    enabled: !!q && !example?.where && !linked,
    staleTime: 300_000,
    retry: false,
  });
  const contrastQ = useQuery({ queryKey: ["contrast-sides", contrast, hold], queryFn: ({ signal }) => recurringSides(contrast, hold, signal), enabled: !!contrast && !q, staleTime: 300_000, retry: false });
  // a comparison: an example's groups, the two groups a question was read into, or a recurring contrast's sides
  const comparison = useMemo<Comparison | undefined>(
    () => (q ? (example?.groups ? { groups: example.groups, equal: example.equal } : readComparison(cube, readQ.data?.answer)) : contrastQ.data),
    [q, example, cube, readQ.data, contrastQ.data]
  );
  // the samples an example or a comparison brings
  const origin = useMemo(() => {
    if (!cube || !comparison) return null;
    const want = new Set(comparison.groups.flatMap((g) => g.gsms));
    return new Set(cube.w.samples.gsm.flatMap((g, i) => (want.has(g) ? [i] : [])));
  }, [cube, comparison]);

  const [choices, setChoices] = useState<Choices>(noChoices);
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const [said, setSaid] = useState<{ q: string; line: string; unplaced: string[] } | null>(null);
  const [again, setAgain] = useState(0);
  // fields fold to one line each; cell type opens first, and a search opens the fields it set
  const [unfolded, setUnfolded] = useState<Set<string>>(() => new Set(["cell_type"]));
  // the fields the last search set, first in the column (kept until the next search, so a field does not move under a click)
  const [lead, setLead] = useState<string[]>([]);
  // a question's filter (or a comparison's samples, or the choices an address carries) becomes choices once the atlas and the answer
  // are here: once per address, or when asked again. `wrote` is the address this page wrote itself for choices it already holds.
  const applied = useRef<string | null>(null);
  const wrote = useRef<string | null>(null);
  // what the question or the comparison set by itself, as an address says it: choices that differ from it go in the address
  const asked = useRef<string | null>("");
  useEffect(() => {
    const key = `${address}|${again}`;
    if (!cube || applied.current === key) return;
    const own = wrote.current === address;
    wrote.current = null;
    if (own) {
      applied.current = key;
      return;
    }
    const open = (c: Choices) => {
      setChoices(c);
      setOpened(partialCalls(cube, c));
      // the fields set lead the column, open
      const panels = [...new Set(activeFields(c).map(panelOf))];
      setLead(panels);
      setUnfolded(new Set(["cell_type", ...panels]));
    };
    if (linked || !q) {
      if (contrast && !q && !comparison) return;
      const first = applied.current === null;
      applied.current = key;
      asked.current = q ? null : "";
      const c = linked ? choicesFrom(cube, params, origin) : { ...noChoices(), keep: origin };
      // the bare page on arrival: nothing to set
      if (!first || linked || origin) open(c);
      setSaid(q ? { q, line: setLine(cube, c, []), unplaced: [] } : null);
      return;
    }
    let where: unknown;
    let filters: Parameters<typeof whereToChoices>[1] = [];
    if (example?.where) where = example.where;
    else if (readQ.data) {
      where = readQ.data.answer.query.where;
      filters = readQ.data.answer.filters;
    } else return;
    applied.current = key;
    // two groups read from the question: the boxes both share, and each group's samples kept
    const read = !example?.where && comparison ? readQ.data?.answer : undefined;
    const r = read ? sharedChoices(cube, read, origin) : whereToChoices(where, filters, cube);
    asked.current = choiceParams(cube, r.choices, origin).toString();
    open(r.choices);
    // every word of the question is used or shown: the words the reading could not place are shown with what the boxes could not hold
    const notUsed = [...r.unplaced, ...(readQ.data?.answer.question?.unparsed ?? [])];
    const named = example?.where ? example.groups : read ? comparison?.groups : undefined;
    setSaid({ q, line: named ? `Set ${named.map((g) => g.name).join(" vs ")}.` : setLine(cube, r.choices, r.unplaced), unplaced: example?.where ? [] : notUsed });
  }, [cube, q, readQ.data, example, again, address, params, linked, contrast, comparison, origin]);
  // the choices go in the address as they are made, in place, so a reload or a copied link opens the same cells
  const settled = useDebounced(choices, 300);
  useEffect(() => {
    if (!cube || settled !== choices || applied.current !== `${address}|${again}`) return;
    const own = choiceParams(cube, settled, origin);
    const next = withChoices(params, own.toString() === asked.current ? null : own).toString();
    if (next === withChoices(params, linked ? choiceParams(cube, choicesFrom(cube, params, origin), origin) : null).toString()) return;
    wrote.current = next;
    navigate({ search: next ? `?${next}` : "" }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const [qcTick, setQcTick] = useState(0);
  // a click checks its box at once; the recount, which takes longer, follows
  const counted = useDeferredValue(choices);
  // qcTick: the per-cell range shares inside the cube changed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rc = useMemo<Recount | null>(() => (cube ? cube.recount(counted) : null), [cube, counted, qcTick]);
  // until the atlas is here, the page is drawn from the counts made at build time
  const snap = useMemo(() => snapshotView(snapshot), []);
  const view = rc ?? snap.rc;
  // The cell index behind the boxes is rebuilt once a day, so it trails the shipped catalog. With nothing chosen the headline is
  // the atlas itself, and quotes the live catalog totals (the same source as every other page) when they are ahead of the index.
  const live = useCorpusStats();
  const wholeAtlas = !q && !contrast && !linked && !hasChoices(choices);
  const head = wholeAtlas && live ? { cells: Math.max(view.cells, live.cells_in_files), samples: Math.max(view.samples, live.samples_in_files), studies: Math.max(view.studies, live.studies_with_files) } : view;
  // the whole atlas with every box checked: the order of every panel's values, and the scale of the age and year histograms
  const atlasRc = useMemo(() => (cube ? cube.recount(noChoices()) : snap.rc), [cube, snap]);
  const levels = useMemo(() => Object.fromEntries(FIELDS.map((f) => [f.key, atlasLevels(atlasRc.fields[f.key], cube ? (k) => cube.termInfo(f.key, k) : undefined)])) as Record<string, Level[]>, [atlasRc, cube]);
  // timings, for the benchmark walks (window.__findTimings)
  useEffect(() => {
    if (!rc) return;
    const w = window as unknown as { __findTimings?: { recount: number[]; atlas?: { ms: number; bytes: number } } };
    w.__findTimings ??= { recount: [] };
    w.__findTimings.recount.push(rc.ms);
    if (atlasQ.data) w.__findTimings.atlas = { ms: atlasQ.data.ms, bytes: atlasQ.data.bytes };
  }, [rc, atlasQ.data]);

  // the samples in play, for the UMI and gene histograms and the exact range counts (only when there are few enough)
  const scanKey = useMemo(() => (rc && cube && rc.samples > 0 && rc.samples <= MAX_SCAN_SAMPLES ? cube.w.samples.gsm.filter((_, i) => rc.perSample[i] > 0).join(",") : ""), [rc, cube]);
  const scanSettled = useDebounced(scanKey, 500);
  const scan = useMemo(() => (scanSettled ? { samples: scanSettled.split(",") } : null), [scanSettled]);
  const sampleQ = useQuery({
    queryKey: ["find-sample", cube?.w.index_version, scanSettled],
    queryFn: ({ signal }) => cellSample(cube!.w, scan, signal),
    enabled: !!cube && !!scan,
    staleTime: 600_000,
    retry: 1,
  });
  const sample = scan ? (sampleQ.data?.sample ?? null) : null;

  // per-cell ranges: estimate at once from the sample, then the exact count from the cell index
  const qcReq = useRef(0);
  useEffect(() => {
    if (!cube) return;
    if ((!choices.umi && !choices.genes) || !scan) {
      if (cube.qcBasis !== "none") {
        cube.qc.fill(1);
        cube.qcBasis = "none";
        setQcTick((t) => t + 1);
      }
      return;
    }
    if (sample) {
      cube.qc = estimateQc(cube, sample, choices.umi, choices.genes);
      cube.qcBasis = "estimate";
      setQcTick((t) => t + 1);
    }
    const id = ++qcReq.current;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      rangeCount(cube.w, scan, choices.umi, choices.genes, ctl.signal)
        .then((r) => {
          if (id !== qcReq.current) return;
          cube.qc = exactQc(cube, r.groups);
          cube.qcBasis = "exact";
          setQcTick((x) => x + 1);
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [cube, sample, scan, choices.umi, choices.genes]);

  /** Ask: a new search from what is in the box (the same question again resets the boxes to what it set). */
  const submit = useCallback(
    (raw?: string) => {
      const t = (raw ?? text).trim().slice(0, MAX_Q);
      if (!t) return;
      const known = EXAMPLES.some((e) => e.q === t);
      if (!user && !known && aiSearches.count() >= FREE_AI_SEARCHES) {
        setGate("search");
        return;
      }
      if (!user && !known && t !== q) aiSearches.bump();
      if (t === q && !linked) setAgain((n) => n + 1);
      else navigate(`/search?${new URLSearchParams({ q: t })}`);
    },
    [text, user, navigate, q, linked]
  );
  const startOver = () => {
    setLead([]);
    setUnfolded(new Set(["cell_type"]));
    setChoices(noChoices());
    setSaid(null);
    setOpened(new Set());
    setText("");
    if (q || contrast) navigate(q ? "/" : "/search");
  };

  const toggle = (field: string, key: number) =>
    setChoices((c) => {
      const out = new Set(c.out[field] ?? []);
      if (out.has(key)) out.delete(key);
      else out.add(key);
      return { ...c, out: { ...c.out, [field]: out } };
    });
  // every value of a field checked, or none ("not recorded" too), so the visitor can check only what they want
  const setAll = (field: string, on: boolean) =>
    setChoices((c) => ({ ...c, out: { ...c.out, [field]: on ? new Set<number>() : new Set([...(levels[field] ?? []).map((v) => v.key), ...(rc?.fields[field] ?? []).map((v) => v.key), NONE]) } }));
  /** Check these values and no others of the field. */
  const setOnly = (field: string, keys: number[]) =>
    setChoices((c) => {
      const all = field === "cell_type" && cube ? cube.w.cell_types.map((_, i) => i) : [...(levels[field] ?? []).map((v) => v.key), ...(rc?.fields[field] ?? []).map((v) => v.key), NONE];
      const out = new Set(all);
      for (const k of keys) out.delete(k);
      return { ...c, out: { ...c.out, [field]: out } };
    });
  const toggleStudy = (i: number) =>
    setChoices((c) => {
      const s = new Set(c.studies);
      if (s.has(i)) s.delete(i);
      else s.add(i);
      return { ...c, studies: s };
    });

  // a chip clears its field, or opens it in the column
  const clearField = (key: string) =>
    setChoices((c) =>
      key === "age"
        ? { ...c, age: null, noAge: false }
        : key === "year"
          ? { ...c, year: null }
          : key === "studies"
            ? { ...c, studies: new Set() }
            : key === "keep"
              ? { ...c, keep: null }
              : { ...c, out: { ...c.out, [key]: new Set<number>() } }
    );
  const sideRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);
  const getRef = useRef<HTMLDivElement | null>(null);
  const showField = (field: string, name: string) => {
    const key = panelOf(field);
    const title = key === "development_stage" ? STAGE_PANEL : name;
    if (key === "studies" || key === "keep") return mainRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setUnfolded((u) => new Set(u).add(key));
    requestAnimationFrame(() => {
      const head = [...(sideRef.current?.querySelectorAll(".p h3.fh .ft") ?? [])].find((e) => e.textContent === title);
      head?.closest(".p")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  // the layers of every download (the rail's and each sample's)
  const [layers, setLayers] = useState<Set<string>>(new Set(["counts"]));

  const foldOf = (key: string): Fold => ({
    open: unfolded.has(key),
    onToggle: () =>
      setUnfolded((s) => {
        const n = new Set(s);
        if (n.has(key)) n.delete(key);
        else n.add(key);
        return n;
      }),
  });
  const gateDownload = () => {
    if (!user && downloads.count() >= FREE_DOWNLOADS) {
      setGate("download");
      return true;
    }
    return false;
  };

  const total = view.cells;
  // the cells of each side of a comparison that pass every choice
  const sideCells = useMemo(() => {
    if (!cube || !rc || !contrast || !comparison) return [];
    const at = new Map(cube.w.samples.gsm.map((g, i) => [g, i]));
    return comparison.groups.map((g) => g.gsms.reduce((k, gsm) => k + (rc.perSample[at.get(gsm) ?? -1] ?? 0), 0));
  }, [cube, rc, contrast, comparison]);
  const setKeys = (field: string, keys: number[], keep: boolean) =>
    setChoices((c) => {
      const out = new Set(c.out[field] ?? []);
      for (const k of keys) if (keep) out.delete(k);
      else out.add(k);
      return { ...c, out: { ...c.out, [field]: out } };
    });
  const panel = (key: string, children?: ReactNode) => {
    const f = FIELDS.find((x) => x.key === key)!;
    const groups = cube ? cube.groupsOf(key) : [];
    return (
      <Panel
        key={key}
        title={key === "development_stage" ? STAGE_PANEL : f.title}
        field={key}
        source={f.source}
        doc={f.doc}
        levels={levels[key] ?? []}
        values={view.fields[key] ?? []}
        total={total}
        atlasTotal={atlasRc.cells}
        onToggle={(k) => toggle(key, k)}
        onAll={(on) => setAll(key, on)}
        onSet={(keys, keep) => setKeys(key, keys, keep)}
        onOnly={(keys) => setOnly(key, keys)}
        out={choices.out[key] ?? NO_KEYS}
        broad={(l) => broadName(key, l)}
        groups={groups.length ? groups : undefined}
        groupCells={view.groups?.[key]}
        groupCellsIn={view.groupsIn?.[key]}
        rank={key === "development_stage" ? byStage : undefined}
        noun={key === "development_stage" ? "stage" : undefined}
        set={key === "development_stage" && (choices.age || choices.noAge) ? `age ${ageSummary(choices)}` : undefined}
        fold={foldOf(key)}
      >
        {children}
      </Panel>
    );
  };
  // what the choices leave out because the value is missing: said once, near the total
  const excluded = (rc ? FIELDS.filter((f) => choices.out[f.key]?.has(NONE)).map((f) => ({ f, cells: (rc.fields[f.key] ?? []).find((v) => v.key === NONE)?.cells ?? 0 })) : []).filter((x) => x.cells > 0).sort((a, b) => b.cells - a.cells);
  const ctCover = useMemo(() => {
    const k = cube ? cube.w.cell_types.findIndex((t) => !t.id) : -1;
    return k >= 0 ? coverText("cell_type", atlasRc.ctOwn[k], atlasRc.cells) : undefined;
  }, [cube, atlasRc]);
  const reading = !!q && !example?.where && readQ.isFetching;
  const waiting = !!q && said?.q !== q && !readQ.error; // asked, and the boxes are not yet checked for it
  // the whole atlas's counts are not the answer to a question, a comparison or a link that is still being read
  const counting = !atlasQ.error && ((!!q && !linked && waiting) || (!cube && !wholeAtlas) || (!!contrast && !q && !comparison && !contrastQ.error));
  const err = readQ.error as FindError | null;
  const changed = hasChoices(choices);
  const hints = useMemo(() => (cube && rc && rc.cells === 0 ? relaxHints(cube, choices) : []), [cube, rc, choices]);

  return (
    <div className="min-h-screen flex flex-col">
    <a href="#found" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-3">
      Skip to the cells found
    </a>
    <Navbar />
    <div className="fx flex-1">
      <main>
        <div className="frame">
          <div className="sheet">
            <div className="top">
              <h1 className="sr-only">Search cells</h1>
              <Prompt value={text} onChange={setText} onSubmit={() => submit()} busy={reading} placeholder="Describe the cells you need" />
              <div className="said" aria-live="polite">
                {q ? (
                  err ? (
                    <span className="err">That did not read: {err.message}</span>
                  ) : waiting ? (
                    <span className="wait">
                      <SearchMark size={12} busy />
                      {reading ? "Reading your question…" : "Checking the boxes…"}
                    </span>
                  ) : example?.where || !cube ? (
                    <span className="set" title={said?.line}>
                      {said?.line}
                    </span>
                  ) : (
                    <Chips words={describeFields(cube, choices, 2, rc ?? undefined)} unplaced={(said?.unplaced ?? []).filter((w) => !BALANCED.test(w))} asked onOpen={showField} onClear={clearField} onReset={changed ? startOver : undefined} />
                  )
                ) : contrast ? (
                  contrastQ.error ? (
                    <span className="err">
                      That comparison is not listed any more. <Link to="/contrasts">See the current ones</Link>
                    </span>
                  ) : !cube || !rc || !comparison ? (
                    <span className="wait">
                      <SearchMark size={12} busy />
                      Opening the comparison…
                    </span>
                  ) : (
                    <>
                      {choices.keep && (
                        <span className="set">
                          {comparison.groups.map((g, i) => (
                            <span key={g.name}>
                              {i > 0 && " vs "}
                              <b>{g.name}</b> ({fmtK(sideCells[i])} cells)
                            </span>
                          ))}
                          {comparison.studies ? ` · the same comparison in ${plural(comparison.studies, "study", "studies")}` : ""}
                        </span>
                      )}
                      <Chips words={describeFields(cube, choices, 2, rc).filter((w) => w.key !== "keep")} unplaced={[]} onOpen={showField} onClear={clearField} onReset={startOver} />
                    </>
                  )
                ) : changed && cube ? (
                  <Chips words={describeFields(cube, choices, 2, rc ?? undefined)} unplaced={[]} onOpen={showField} onClear={clearField} onReset={startOver} />
                ) : (
                  <span className="try" style={{ visibility: tryEx ? undefined : "hidden" }}>
                    Try{" "}
                    <a className="u" href={`/search?${new URLSearchParams({ q: (tryEx ?? EXAMPLES[0]).q })}`} onClick={(ev) => (ev.preventDefault(), submit((tryEx ?? EXAMPLES[0]).q))}>
                      {(tryEx ?? EXAMPLES[0]).q}
                    </a>
                  </span>
                )}
              </div>
              <div className="headline" id="found" aria-busy={counting}>
                {counting ? <span className="n" aria-label="Counting">…</span> : <Num className="n" value={head.cells} />}
                <span className="of">
                  cells{!counting && <> · {fmt(head.samples)} samples · {plural(head.studies, "study", "studies")}</>}
                  {cube?.qcBasis === "estimate" && " · about, until the cell index counts the ranges"}
                </span>
                {!rc ? (
                  atlasQ.error ? (
                    <span className="load err">The atlas did not load: {(atlasQ.error as Error).message}</span>
                  ) : (
                    <span className="load" title="The page counts every choice in your browser once the atlas is here">
                      <SearchMark size={12} busy />
                      Loading the atlas · {Math.round(loaded * 100)}%
                    </span>
                  )
                ) : null}
              </div>
              {excluded.length > 0 && (
                <p className="hint" aria-live="polite">
                  {excluded.slice(0, 2).map((x, i) => (
                    <span key={x.f.key}>
                      {i > 0 && " "}
                      {absenceSentence(x.f.key, x.f.title, x.cells)}
                    </span>
                  ))}
                  {excluded.length > 2 && ` ${excluded.length - 2} more fields leave out cells with no value.`}
                </p>
              )}
              {hints.length > 0 && (
                <p className="hint">
                  <span className="relax">
                    No cells match every box. You could allow{" "}
                    {hints.map((h, i) => (
                      <span key={h.what}>
                        {i > 0 && (i === hints.length - 1 ? " or " : ", ")}
                        <a className="u" role="button" onClick={() => setChoices((c) => h.apply(c))}>
                          {h.what}
                        </a>{" "}
                        ({fmtK(h.cells)} cells)
                      </span>
                    ))}
                    .
                  </span>
                </p>
              )}
            </div>
            {/* on a phone the parts follow one another: one tap to each */}
            <nav className="jump" aria-label="On this page">
              <button type="button" onClick={() => sideRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                Fields{activeFields(choices).length ? ` · ${activeFields(choices).length} set` : ""}
              </button>
              <button type="button" onClick={() => mainRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                Studies · {fmt(view.studies)}
              </button>
              <button type="button" onClick={() => getRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                Get cells
              </button>
            </nav>
            {/* fields in one column, each folded to a line that says what is set in it */}
            <aside ref={sideRef} className={`side${rc && cube ? "" : " wait"}`} aria-busy={!rc} aria-label="Fields">
              {[...lead, ...FIELD_ORDER.filter((k) => !lead.includes(k))].filter((k) => inRail(k, choices)).map((k) =>
                k === "cell_type" ? (
                  <TreePanel key={k} cube={cube ?? snap.tree} rc={view} atlasTree={atlasRc.ctTree} atlasOwn={atlasRc.ctOwn} cover={ctCover} total={total} checkedOut={cube ? (choices.out.cell_type ?? NO_KEYS) : undefined} onSet={(keys, keep) => setKeys("cell_type", keys, keep)} onOnly={(keys) => setOnly("cell_type", keys)} opened={opened} setOpened={setOpened} fold={foldOf("cell_type")} />
                ) : k === "development_stage" ? (
                  panel(k, <AgeChart rc={view} atlas={atlasRc} choices={choices} setChoices={setChoices} total={total} />)
                ) : k === "year" ? (
                  <YearPanel key={k} rc={view} atlas={atlasRc} choices={choices} setChoices={setChoices} fold={foldOf("year")} />
                ) : (
                  panel(k)
                )
              )}
            </aside>
            <div className="getcol" ref={getRef}>
              {cube && rc ? (
                <Rail cube={cube} rc={rc} choices={choices} setChoices={setChoices} sample={sample} sampleLoading={!!scan && sampleQ.isLoading} scanOk={!!scanKey} comparison={comparison} question={q} signedIn={!!user} onGate={() => setGate("download")} gated={gateDownload} layers={layers} setLayers={setLayers} />
              ) : (
                <RailWaiting />
              )}
            </div>
            <div className="main" ref={mainRef}>
              <Studies rows={view.studyRows} total={rc ? view.studyRows.length : snapshot.nStudyRows} rc={view} cube={cube} choices={choices} onToggle={rc ? toggleStudy : undefined} layers={layers} gated={gateDownload} />
            </div>
          </div>
        </div>
      </main>
      {gate && (
        <div className="modal" role="dialog" aria-modal="true" onClick={() => setGate(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            {gate === "search" ? (
              <>
                <h4>Sign in to keep asking</h4>
                <p>An account is free. Every box on the page still works without one.</p>
                <div className="row">
                  <button type="button" className="btn" onClick={() => setGate(null)}>
                    Not now
                  </button>
                  <button type="button" className="btn dark" onClick={() => (setGate(null), openSignIn({ reason: "search" }))}>
                    Sign in
                  </button>
                </div>
              </>
            ) : (
              <>
                <h4>Sign in to keep downloading</h4>
                <p>An account is free.</p>
                <div className="row">
                  <button type="button" className="btn" onClick={() => setGate(null)}>
                    Not now
                  </button>
                  <button type="button" className="btn dark" onClick={() => (setGate(null), openSignIn({ reason: "downloads" }))}>
                    Sign in
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
    <Footer />
    </div>
  );
}

/** The ways to get cells while the atlas loads: what they will offer, nothing to click yet. */
function RailWaiting() {
  return (
    <section className="get" aria-busy="true">
      <div className="geth">
        <h2>Get these cells</h2>
      </div>
      <Ways way="files" disabled />
      <div className="wayb">
        <WayIntro way="files" />
        <div className="wcols">
          <div className="step" style={{ borderTop: 0, paddingTop: 0 }}>
            <div className="sh">
              <span>How many cells</span>
              <b>10,000</b>
            </div>
            <div className="shim" style={{ height: 2, margin: "12px 0 10px" }} />
          </div>
          <div>
            <button type="button" className="go" disabled>
              <SearchMark size={14} busy light />
              Loading the atlas
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** An age choice in a few words. */
const ageSummary = (c: Choices) => (c.age ? ageText(c.age) + (c.noAge ? "" : " or not recorded") : c.noAge ? "recorded only" : "any");

/** Donor age as a chart to drag a range over, conception to old age: the top of the age and stage panel. */
function AgeChart({ rc, atlas, choices, setChoices, total }: { rc: Recount; atlas: Recount; choices: Choices; setChoices: (f: (c: Choices) => Choices) => void; total: number }) {
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const shown = draft ?? choices.age;
  const inRange = choices.age ? rc.age.lo.reduce((a, y, i) => a + (y >= choices.age![0] - 1e-6 && y <= choices.age![1] ? rc.age.cells[i] : 0), 0) : 0;
  // the scale of the whole atlas, so the bars do not grow or shrink with the selection
  const max = Math.max(1, ...atlas.age.cells);
  return (
    <div className="agechart" role="group" aria-label="Age">
      <p className="sub">
        {shown ? (
          <>
            <b>{ageText(shown)}</b>
            {!draft && <> · {fmtK(inRange)} cells</>}
          </>
        ) : (
          <>conception to old age · known for {fmtK(rc.age.known)} cells</>
        )}
      </p>
      <RangeHist
        edges={[...AGE_BINS.map((b) => b.lo), AGE_TOP]}
        labels={AGE_BINS.map((b) => b.label)}
        cells={rc.age.cells}
        max={max}
        range={choices.age}
        onDraft={setDraft}
        onRange={(r) => setChoices((c) => ({ ...c, age: r }))}
      />
      {/* the stages under the chart already count what is missing; this row is for leaving it out of an age range */}
      {(choices.age || choices.noAge) && <div className="bars" style={{ marginTop: 6 }}>
        <Row label="no age in years or weeks" absent cells={rc.age.unknown} total={total} state={choices.noAge ? "off" : "on"} onToggle={() => setChoices((c) => ({ ...c, noAge: !c.noAge }))} />
      </div>}
    </div>
  );
}

/** The study's year (GEO's public date): a range over the years the atlas holds. */
function YearPanel({ rc, atlas, choices, setChoices, fold }: { rc: Recount; atlas: Recount; choices: Choices; setChoices: (f: (c: Choices) => Choices) => void; fold?: Fold }) {
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const y = rc.year;
  if (!y.lo.length) return null;
  const years = (r: [number, number]): [number, number] => [Math.round(r[0]), Math.floor(r[1] + 1e-6)];
  const shown = draft ? years(draft) : choices.year;
  const inRange = choices.year ? y.lo.reduce((a, v, i) => a + (v >= choices.year![0] && v <= choices.year![1] ? y.cells[i] : 0), 0) : 0;
  const max = Math.max(1, ...atlas.year.cells);
  const summary = choices.year ? (choices.year[0] === choices.year[1] ? String(choices.year[0]) : `${choices.year[0]} to ${choices.year[1]}`) : "any";
  if (fold && !fold.open)
    return (
      <div className="p folded">
        <FoldHead title="Year" summary={summary} fold={fold} />
      </div>
    );
  return (
    <div className={`p${fold ? " unfolded" : ""}`}>
      {fold ? (
        <>
          <FoldHead title="Year" summary={summary} fold={fold} />
          <div className="fsub">
            <i>
              from GEO
              <Q to="/docs/labels#year" title="How the year is recorded" />
            </i>
          </div>
        </>
      ) : (
        <h3>
          <span>
            Year
            <Q to="/docs/labels#year" title="How the year is recorded" />
          </span>
          <i>from GEO</i>
        </h3>
      )}
      <p className="sub">
        {shown ? (
          <>
            <b>{shown[0] === shown[1] ? shown[0] : `${shown[0]} to ${shown[1]}`}</b>
            {!draft && <> · {fmtK(inRange)} cells</>}
          </>
        ) : (
          <>
            study made public on GEO · {y.lo[0]} to {y.lo[y.lo.length - 1]}
          </>
        )}
      </p>
      <RangeHist
        edges={[...y.lo, y.max]}
        labels={y.lo.map(String)}
        cells={y.cells}
        max={max}
        range={choices.year}
        onDraft={setDraft}
        onRange={(r) => setChoices((c) => ({ ...c, year: r ? years(r) : null }))}
      />
    </div>
  );
}

// ── studies ──────────────────────────────────────────────────────────────────

const PAGE_SIZES = [25, 50, 100];

/** Sample fields whose values tell a study's samples apart, in the order they are named. */
const TELL_FIELDS = ["disease", "donor_status", "tissue", "sample_source", "perturbation_agent", "perturbation", "cell_line", "tumor_sample_type", "sorted", "development_stage", "chemistry"];

/** For each sample, the values that differ between the samples listed (at most three fields), and the age when it differs. */
function tellApart(cube: Cube, idx: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>(idx.map((i) => [i, []]));
  let used = 0;
  for (const f of TELL_FIELDS) {
    if (used >= 3) break;
    const codes = cube.sampleCodes[f];
    if (!codes) continue;
    const text = (i: number) => [...codes[i]].filter((k) => k !== NONE).map((k) => cube.label(f, k)).join(", ");
    const vals = new Set(idx.map(text));
    if (vals.size < 2) continue;
    used++;
    for (const i of idx) {
      const t = text(i);
      if (t) out.get(i)!.push(t);
    }
  }
  const ages = new Set(idx.map((i) => cube.ages[i]).filter((a) => !Number.isNaN(a)));
  if (ages.size > 1) for (const i of idx) if (!Number.isNaN(cube.ages[i])) out.get(i)!.push(cube.ages[i] < 0 ? ageText([cube.ages[i], cube.ages[i]]) : `${+cube.ages[i].toFixed(1)} y`);
  return out;
}

/** A study's samples: each with its cells in the selection and in all, what tells it apart, and its own download. */
function StudySamples({ gse, study, cube, rc, choices, layers, gated }: { gse: string; study: number; cube: Cube; rc: Recount; choices: Choices; layers: Set<string>; gated: () => boolean }) {
  const titles = useQuery({ queryKey: ["gse-titles", gse], queryFn: () => apiClient.gse(gse), staleTime: 3_600_000, retry: 0 });
  const titleOf = useMemo(() => new Map((titles.data?.samples ?? []).map((s) => [s.gsm_id, s.title ?? s.source ?? ""])), [titles.data]);
  const gone = useMemo(() => cube.gone(choices), [cube, choices]);
  const idx = useMemo(() => {
    const xs: number[] = [];
    for (let i = 0; i < cube.nSamples; i++) if (cube.w.samples.study[i] === study && !gone[i]) xs.push(i);
    return xs.sort((a, b) => (cube.w.samples.gsm[a] < cube.w.samples.gsm[b] ? -1 : 1));
  }, [cube, study, gone]);
  const tell = useMemo(() => tellApart(cube, idx), [cube, idx]);
  const size = cube.sampleSize();
  const where = useMemo(() => choicesWhere(cube, choices), [cube, choices]);
  const [dl, setDl] = useState<{ gsm: string; s: DlState } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // a sample (its index) or the whole study (-1): every selected cell, with no cap
  const get = async (i: number) => {
    if (gated()) return;
    const key = i < 0 ? gse : cube.w.samples.gsm[i];
    const xs = uniSamples(cube, rc, i < 0 ? { study } : { sample: i });
    const plan = uniformParts(xs, xs.reduce((k, x) => k + Math.floor(x.cells), 0), where, choices.low);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const done = await runDownload(plan, [...layers], ctl.signal, (s) => setDl({ gsm: key, s }));
      downloads.bump();
      setDl({ gsm: key, s: done });
    } catch (e) {
      setDl({ gsm: key, s: (e as Error).name === "AbortError" ? { kind: "idle" } : { kind: "error", message: (e as Error).message } });
    }
  };
  const running = !!dl && busy(dl.s);
  const all = idx.reduce((k, i) => k + rc.perSample[i], 0);
  const state = (key: string, n: number, label: string, title: string, i: number) => {
    const mine = dl?.gsm === key ? dl.s : null;
    return (
      <>
        {mine && busy(mine) ? (
          <span className="st">
            <SearchMark size={11} busy />
            {mine.kind === "joining" ? "joining" : mine.kind === "downloading" ? `${(mine.bytes / 1e6).toFixed(1)} MB` : mine.kind === "getting" && mine.parts > 1 ? `file ${mine.part} of ${mine.parts}` : "getting"}
          </span>
        ) : mine?.kind === "done" ? (
          <span className="st ok">✓ {fmtK(mine.cells)}</span>
        ) : (
          <button type="button" className="u" disabled={n <= 0 || running} title={n > 0 ? title : "No cells in your selection"} onClick={() => void get(i)}>
            {label}
          </button>
        )}
        {mine?.kind === "error" && <span className="err" title={mine.message}>failed</span>}
      </>
    );
  };
  return (
    <div className="kids">
      <table>
        <thead>
          <tr>
            <th className="gsm">Sample</th>
            <th className="ti" />
            <th className="c num" title="cells in your selection">
              Selected
            </th>
            <th className="c num" title="every cell of the sample">
              All
            </th>
            <th className="dl" />
          </tr>
        </thead>
        <tbody>
          {idx.map((i) => {
            const gsm = cube.w.samples.gsm[i];
            const n = rc.perSample[i];
            return (
              <tr key={gsm} className={n > 0 ? "" : "z"}>
                <td className="gsm mono">{gsm}</td>
                <td className="ti">
                  <span className="tt">{titleOf.get(gsm) || (titles.isLoading ? "…" : "")}</span>
                  {(tell.get(i) ?? []).length > 0 && <span className="tl">{tell.get(i)!.join(" · ")}</span>}
                </td>
                <td className="c num">{fmtK(n)}</td>
                <td className="c num">{fmtK(size[i])}</td>
                <td className="dl">{state(gsm, n, "Download", `Download the ${fmt(n)} cells of ${gsm} in your selection`, i)}</td>
              </tr>
            );
          })}
        </tbody>
        {idx.length > 1 && (
          <tfoot>
            <tr>
              <td className="gsm">All</td>
              <td className="ti" />
              <td className="c num">{fmtK(all)}</td>
              <td className="c num">{fmtK(idx.reduce((k, i) => k + size[i], 0))}</td>
              <td className="dl">{state(gse, all, "Download all", `Download the ${fmt(all)} cells of ${gse} in your selection, every sample`, -1)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {!idx.length && <p className="none">No samples of this study pass the boxes above.</p>}
    </div>
  );
}

function Studies({ rows: all, total, rc, cube, choices, onToggle, layers, gated }: { rows: StudyRow[]; total: number; rc: Recount; cube: Cube | null; choices: Choices; onToggle?: (i: number) => void; layers: Set<string>; gated: () => boolean }) {
  // most cells first; a study keeps its place when it is unchecked
  const rows = useMemo(() => all.filter((r) => r.cells > 0 || r.out).sort((a, b) => b.cells - a.cells || (a.gse < b.gse ? -1 : 1)), [all]);
  const kept = rows.filter((r) => !r.out).length;
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * size, (at + 1) * size);
  useEffect(() => setPage(0), [size, rows.length]);
  const flip = (gse: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(gse)) n.delete(gse);
      else n.add(gse);
      return n;
    });
  return (
    <div className="tb studies">
      <table>
        <thead>
          <tr>
            <th className="sck" />
            <th className="acc">
              Study
              <Q to="/docs/processing#made" title="How studies are processed" />
            </th>
            <th className="ti">{!onToggle && <i>the largest, until the atlas loads</i>}</th>
            <th className="k num">Samples</th>
            <th className="c num">Cells</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const isOpen = open.has(r.gse) && !!cube && !!onToggle;
            return [
              <tr key={r.gse} className={`${r.out ? "off" : ""}${isOpen ? " exp" : ""}`} onClick={onToggle ? () => flip(r.gse) : undefined}>
                <td
                  className="sck"
                  role="checkbox"
                  aria-checked={!r.out}
                  aria-label={`${r.out ? "Include" : "Leave out"} ${r.gse}`}
                  tabIndex={onToggle ? 0 : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggle?.(r.i);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      onToggle?.(r.i);
                    }
                  }}
                >
                  <Check state={r.out ? "off" : "on"} />
                </td>
                <td className="acc">
                  <a href={`/study/${r.gse}`} onClick={(e) => e.stopPropagation()} className="u">
                    {r.gse}
                  </a>
                  {r.year && <span>{r.year}</span>}
                </td>
                <td className="ti">
                  <div className="tiw">
                    {onToggle && (
                      <button
                        type="button"
                        className="car"
                        aria-expanded={isOpen}
                        aria-label={isOpen ? `Hide the samples of ${r.gse}` : `Show the samples of ${r.gse}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          flip(r.gse);
                        }}
                      >
                        {isOpen ? "▾" : "▸"}
                      </button>
                    )}
                    {/* two lines until the row opens; the paper's link keeps its place at the end of the first */}
                    <span className="tt" title={isOpen ? undefined : r.title ?? undefined}>
                      {r.title ?? ""}
                    </span>
                    {r.pmid && (
                      <a className="pm" href={`https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`} target="_blank" rel="noreferrer" title={`PubMed ${r.pmid}`} aria-label={`The paper on PubMed (${r.pmid})`} onClick={(e) => e.stopPropagation()}>
                        <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
                        </svg>
                      </a>
                    )}
                  </div>
                </td>
                <td className="k num" title={fmt(r.samples)}>
                  {fmtK(r.samples)}
                </td>
                <td className="c num">
                  <Num value={r.cells} short />
                </td>
              </tr>,
              isOpen && cube ? (
                <tr key={`${r.gse}-kids`} className="exp kidrow">
                  <td colSpan={5}>
                    <StudySamples gse={r.gse} study={r.i} cube={cube} rc={rc} choices={choices} layers={layers} gated={gated} />
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
        <tfoot>
          <tr>
            <td />
            <td className="acc" colSpan={2}>
              <b>{fmt(onToggle ? kept : rc.studies)}</b> of {plural(onToggle ? rows.length : total, "study", "studies")}
            </td>
            <td className="k num">
              <b title={fmt(rc.samples)}>{fmtK(rc.samples)}</b>
            </td>
            <td className="c num">
              <b>
                <Num value={rc.cells} short />
              </b>
            </td>
          </tr>
        </tfoot>
      </table>
      {rows.length > PAGE_SIZES[0] && (
        <div className="pager">
          <span>
            {fmt(at * size + 1)}–{fmt(Math.min(rows.length, (at + 1) * size))} of {fmt(rows.length)}
          </span>
          <button type="button" disabled={at === 0} onClick={() => setPage(at - 1)} aria-label="Previous page">
            ‹
          </button>
          <button type="button" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} aria-label="Next page">
            ›
          </button>
          <span className="sz">
            Show
            {PAGE_SIZES.map((n) => (
              <button type="button" key={n} className={n === size ? "on" : ""} onClick={() => setSize(n)}>
                {n}
              </button>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

// ── the same cells from code ────────────────────────────────────────────────

/** What each file of the download asks the export for (without the layer), and the cells it gives over its files. */
function fileBodies(plan: Part[]): { body: Record<string, unknown>; cells: number }[] {
  return plan.map((p) => ({
    body: {
      where: p.where ?? null,
      ...(p.groups ? { groups: p.groups.map((g) => ({ name: g.name, where: g.where })) } : {}),
      ...(p.low ? { include_low_qc: true } : {}),
      ...(p.even ? { sampling: "balanced" } : {}),
      ...(p.draw ? { sampling: "uniform", total_cells: p.draw.total, ...(p.draw.studies ? { download_studies: p.draw.studies } : {}) } : {}),
    },
    cells: p.maxCells + (p.draw?.rest ?? 0),
  }));
}

/** A script that asks the export for exactly these files with an API key (a file of more than 10,000 cells continues its draw), then reads them. */
function codeFor(lang: "python" | "r", files: { body: Record<string, unknown>; cells: number }[], layers: string[], origin: string): string {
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
      'os.makedirs("singlet_cells", exist_ok=True)',
      "for i, f in enumerate(FILES, 1):",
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
      '            with open(f"singlet_cells/part{i:02d}_{page:02d}_{layer}.zip", "wb") as out:',
      "                out.write(r.content)",
      '            left -= int(r.headers.get("X-Export-Cells") or 10000)',
      '            after, page = r.headers.get("X-Export-Draw-Next"), page + 1',
      "            if not after:",
      "                break",
      "",
      'adata = singlet.read_cells("singlet_cells")',
    ].join("\n");
  const rjson = json.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return [
    '# remotes::install_github("Singlet-Bio/singlet", subdir = "r"); install.packages(c("httr2", "jsonlite"))',
    'key <- Sys.getenv("SINGLET_API_KEY")  # from singlet.bio/account',
    `files <- jsonlite::fromJSON('${rjson}', simplifyVector = FALSE)`,
    `layers <- c(${layers.map((l) => JSON.stringify(l)).join(", ")})`,
    "",
    'dir.create("singlet_cells", showWarnings = FALSE)',
    "for (i in seq_along(files)) for (layer in layers) {",
    "  left <- files[[i]]$cells; after <- NULL; page <- 1",
    "  while (left > 0) {",
    '    body <- c(files[[i]]$body, list(max_cells = min(10000, left), modality = layer, format = "mtx"))',
    "    if (!is.null(after)) body$after <- after",
    `    resp <- httr2::request("${origin}/api/cells/export") |>`,
    "      httr2::req_auth_bearer_token(key) |>",
    '      httr2::req_body_json(body, auto_unbox = TRUE, null = "null") |>',
    '      httr2::req_perform(path = sprintf("singlet_cells/part%02d_%02d_%s.zip", i, page, layer))',
    '    left <- left - as.numeric(httr2::resp_header(resp, "X-Export-Cells", "10000"))',
    '    after <- httr2::resp_header(resp, "X-Export-Draw-Next"); page <- page + 1',
    "    if (is.null(after)) break",
    "  }",
    "}",
    "",
    'sce <- singlet::read_cells("singlet_cells")',
  ].join("\n");
}

// ── the rail: download cells ────────────────────────────────────────────────

function Rail({
  cube,
  rc,
  choices,
  setChoices,
  sample,
  sampleLoading,
  scanOk,
  comparison,
  question,
  signedIn,
  onGate,
  gated,
  layers,
  setLayers,
}: {
  cube: Cube;
  rc: Recount;
  choices: Choices;
  setChoices: (f: (c: Choices) => Choices) => void;
  sample: CellSample | null;
  sampleLoading: boolean;
  scanOk: boolean;
  comparison?: Comparison;
  /** the question asked: it may say how many cells, and whether to balance them */
  question: string;
  signedIn: boolean;
  onGate: () => void;
  gated: () => boolean;
  layers: Set<string>;
  setLayers: (f: (s: Set<string>) => Set<string>) => void;
}) {
  const [way, setWay] = useState<Way>("files");
  const [tab, setTab] = useState("claude");
  const [lang, setLang] = useState<"python" | "r">("python");
  const [want, setWant] = useState(10000);
  // each study the same number of cells, or every cell the same chance
  const [even, setEven] = useState(false);
  useEffect(() => {
    const said = readAmount(question).amount;
    if (said) setWant(said);
    setEven(BALANCED.test(question));
  }, [question]);
  const [dl, setDl] = useState<DlState>({ kind: "idle" });
  // how to open the file folds under the button, and opens once a download has started
  const [openIt, setOpenIt] = useState(false);
  useEffect(() => {
    if (dl.kind !== "idle" && dl.kind !== "error") setOpenIt(true);
  }, [dl.kind]);
  // how long the first bytes have taken
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    setWaited(0);
    if (dl.kind !== "getting") return;
    const from = Date.now();
    const t = setInterval(() => setWaited(Math.round((Date.now() - from) / 1000)), 1000);
    return () => clearInterval(t);
  }, [dl.kind]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const groups = comparison && choices.keep ? comparison.groups : undefined;
  const equal = !!comparison?.equal;
  // each group names its own samples, so the list of all of them is left out of the filter they share
  const where = useMemo(() => choicesWhere(cube, groups ? { ...choices, keep: null } : choices), [cube, choices, groups]);
  const low = choices.low;
  const uni = useMemo(() => uniSamples(cube, rc), [cube, rc]);
  // a download draws from at most DOWNLOAD_STUDIES studies: what those hold is the most it offers
  const balanced = even && !groups;
  const reach = useMemo(() => (balanced ? balancedReach(uni, where, low) : downloadReach(uni, where, low)), [balanced, uni, where, low]);
  const steps = amountSteps(reach.cells, want);
  const cap = steps[steps.length - 1];
  const target = Math.min(want, cap);
  const pos = Math.max(0, steps.findIndex((s) => s >= target));
  // any change to the selection makes the last download stale
  useEffect(() => {
    if (dl.kind === "done" || dl.kind === "error") setDl({ kind: "idle" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rc, layers, target]);
  // ranges set on a selection that has since grown past what the cell index scans for a click: dropped
  useEffect(() => {
    if (!scanOk && (choices.umi || choices.genes)) setChoices((c) => ({ ...c, umi: null, genes: null }));
  }, [scanOk, choices.umi, choices.genes, setChoices]);

  // histograms of UMIs and genes per cell, over the cells passing every other choice
  const umiEdges = useMemo(() => logBins(100, 200000, 30), []);
  const geneEdges = useMemo(() => logBins(50, 15000, 30), []);
  const noRange = { ...choices, umi: null, genes: null };
  const umiHist = useMemo(() => (sample ? cellHist(cube, sample, rc, noRange, "umi", umiEdges) : []), [sample, rc, umiEdges]); // eslint-disable-line react-hooks/exhaustive-deps
  const geneHist = useMemo(() => (sample ? cellHist(cube, sample, rc, noRange, "genes", geneEdges) : []), [sample, rc, geneEdges]); // eslint-disable-line react-hooks/exhaustive-deps

  const gIdx = useMemo(() => new Map(cube.w.samples.gsm.map((g, i) => [g, i])), [cube]);
  const cellsOf = useCallback((gsm: string) => rc.perSample[gIdx.get(gsm) ?? -1] ?? 0, [rc, gIdx]);
  const per = groups ? groups.map((g) => g.gsms.reduce((k, gsm) => k + cellsOf(gsm), 0)) : [];
  const each = groups && equal ? Math.floor(Math.min(target / groups.length, ...per.filter((x) => x > 0))) : 0;
  const perGroup = groups ? each || Math.max(1, Math.round((target * Math.max(...per)) / (per.reduce((a, b) => a + b, 0) || 1))) : 0;
  // the files of the download, planned before the click so the rail says what they will hold
  const plan = useMemo(() => {
    let parts: Part[];
    if (!rc.cells) parts = [];
    else if (groups && target <= FILE_CELLS) {
      // one file, a share for each group (split into a file per group if it is too much to read at once)
      parts = [{ where, maxCells: perGroup, low, groups: groups.map((g) => ({ name: g.name, where: g.where ? (where ? { and: [where, g.where] } : g.where) : scoped(where, g.gsms), gsms: g.gsms })) }];
    } else parts = balanced ? balancedParts(uni, target, where, low) : uniformParts(uni, target, where, low);
    // files the export would refuse for holding too many values (dense cells), split before asking
    const genesOf = (gsm: string) => Number(cube.w.samples.genes?.[gIdx.get(gsm) ?? -1]) || 2000;
    return fitParts(parts, genesOf, cellsOf, equal);
  }, [where, low, cube, rc, uni, groups, balanced, target, perGroup, equal, gIdx, cellsOf]);
  // the studies and samples the cells will come from, and the largest study's part of them
  const spread = useMemo(() => {
    const st = new Map<number, number>();
    const samples = new Set<string>();
    for (const p of plan) {
      const xs = p.samples ?? [];
      const all = xs.reduce((a, x) => a + x.cells, 0) || 1;
      const studies = new Set(xs.map((x) => cube.w.samples.study[gIdx.get(x.gsm) ?? -1]));
      for (const x of xs) {
        const s = cube.w.samples.study[gIdx.get(x.gsm) ?? -1];
        samples.add(x.gsm);
        const take = p.maxCells + (p.draw?.rest ?? 0);
        st.set(s, (st.get(s) ?? 0) + (p.even ? take / studies.size / xs.filter((y) => cube.w.samples.study[gIdx.get(y.gsm) ?? -1] === s).length : (take * x.cells) / all));
      }
    }
    const sum = [...st.values()].reduce((a, b) => a + b, 0);
    return { studies: st.size, samples: samples.size, top: sum ? Math.max(...st.values()) / sum : 0 };
  }, [plan, cube, gIdx]);
  const shown = groups && target <= FILE_CELLS ? plan.reduce((a, p) => a + (p.groups ?? []).reduce((k, g) => k + Math.min(p.maxCells, (g.gsms ?? []).reduce((n, x) => n + cellsOf(x), 0)), 0), 0) : target;
  const download = async () => {
    if (gated()) return;
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const done = await runDownload(plan, [...layers], ctl.signal, setDl);
      downloads.bump();
      setDl(done);
    } catch (e) {
      if ((e as Error).name === "AbortError") setDl({ kind: "idle" });
      else setDl({ kind: "error", message: (e as Error).message });
    }
  };

  const prompt = promptFor(cube, choices, rc, { amount: shown, groups, equal });
  const file = dl.kind === "done" ? dl.name : "singlet_cells_….zip";
  const lines = READ_LINES[lang];
  const origin = typeof window === "undefined" || /localhost|127\.0\.0\.1/.test(window.location.origin) ? "https://singlet.bio" : window.location.origin;
  const code = codeFor(lang, fileBodies(plan), [...layers], origin);
  const langs = (
    <span id="lang">
      <a className={lang === "python" ? "on" : ""} onClick={() => setLang("python")}>
        <Logo name="python" size={13} /> Python
      </a>
      <a className={lang === "r" ? "on" : ""} onClick={() => setLang("r")}>
        <Logo name="r" size={13} /> R
      </a>
    </span>
  );

  return (
    <section className="get" aria-labelledby="get-h">
      <div className="geth">
        <h2 id="get-h">Get these cells</h2>
      </div>
      <Ways way={way} setWay={setWay} />
      <div className="wayb" role="tabpanel" id={`way-${way}`} aria-labelledby={`way-${way}-tab`}>
        <WayIntro way={way} />
        {way === "files" && (
          <div className="wcols">
            <div>
              <div className="step" style={{ borderTop: 0, paddingTop: 0 }}>
                <div className="sh">
                  <span>How many cells</span>
                  <b>
                    <Num value={shown} />
                  </b>
                </div>
                <input type="range" className="one" min={0} max={steps.length - 1} value={pos} aria-label="Cells to download" aria-valuetext={`${fmt(shown)} cells`} style={{ ["--p" as string]: `${steps.length > 1 ? (100 * pos) / (steps.length - 1) : 100}%` }} onChange={(e) => setWant(steps[Number(e.target.value)])} />
                {groups ? (
                  <div className="cap" style={{ textAlign: "left" }}>
                    {target <= FILE_CELLS ? (
                      <>
                        Groups: {groups.map((g) => g.name).join(" vs ")}
                        {equal ? ", equal numbers" : ""}
                      </>
                    ) : (
                      <>Drawn at random from both sides. The file names each cell's group up to {fmt(FILE_CELLS)} cells.</>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="draw" role="radiogroup" aria-label="How the cells are drawn" hidden={!rc.cells || rc.studies < 2}>
                      <label>
                        <input type="radio" name="draw" checked={!even} onChange={() => setEven(false)} /> Every cell the same chance
                      </label>
                      <label>
                        <input type="radio" name="draw" checked={even} onChange={() => setEven(true)} /> Balanced across studies
                      </label>
                    </div>
                    <p className="tip" hidden={!rc.cells}>
                      From {!balanced && <>{plural(spread.samples, "sample", "samples")} in </>}
                      {fmt(spread.studies)} of {plural(reach.of || rc.studies, "study", "studies")}.
                      {balanced ? <> About {fmt(target / Math.max(1, spread.studies))} cells from each study, fewer where a study has fewer.</> : spread.studies > 1 && spread.top >= 0.25 && <> About {pctText(spread.top)} of them from the largest study.</>}
                      <Q to="/docs/search#sample" title="How the cells of a download are drawn" />
                    </p>
                  </>
                )}
                {!groups && shown > (signedIn ? DAILY_CELLS.signedIn : DAILY_CELLS.anon) && (
                  <p className="tip daily">
                    {signedIn ? (
                      <>More than the {fmt(DAILY_CELLS.signedIn)} cells a day an account downloads: the files stop there until midnight UTC.</>
                    ) : (
                      <>
                        Without an account, {fmt(DAILY_CELLS.anon)} cells a day.{" "}
                        <a className="u" onClick={onGate}>
                          Sign in
                        </a>{" "}
                        for {fmt(DAILY_CELLS.signedIn)}.
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
            <div>
              <button type="button" className={`go${dl.kind === "done" ? " done" : ""}`} disabled={busy(dl) || rc.cells === 0} onClick={download}>
                {dl.kind === "idle" && (rc.cells ? <>Download {fmt(shown)} cells</> : <>No cells to download</>)}
                {dl.kind === "error" && <>Try again</>}
                {dl.kind === "getting" && (
                  <>
                    <SearchMark size={14} busy light />
                    Finding the cells{waited >= 5 ? ` · ${waited} s` : ""}{dl.parts > 1 ? ` · file ${dl.part} of ${dl.parts}` : ""}
                  </>
                )}
                {dl.kind === "downloading" && (
                  <>
                    Downloading{dl.parts > 1 ? ` ${dl.part} of ${dl.parts}` : ""} · {(dl.bytes / 1e6).toFixed(1)} MB
                    <span className="bar" style={{ width: `${(100 * (dl.part - 0.5)) / dl.parts}%` }} />
                  </>
                )}
                {dl.kind === "joining" && (
                  <>
                    <SearchMark size={14} busy light />
                    Making one file · {Math.round(dl.share * 100)}%
                    <span className="bar" style={{ width: `${100 * dl.share}%` }} />
                  </>
                )}
                {dl.kind === "done" && <>✓ Downloaded · {fmt(dl.cells)} cells{dl.apart ? ` in ${dl.files.length} files` : " in one file"}</>}
              </button>
              {dl.kind === "error" && <p className="err">{dl.message}</p>}
              {dl.kind === "getting" && waited >= 5 && <p className="tip">The cells are read from each sample's own file before the download starts, which can take a minute.</p>}
              {dl.kind === "done" && dl.cells < 0.98 * shown && <p className="tip">The samples drawn gave {fmt(dl.cells)} of the {fmt(shown)} cells asked for.</p>}
            </div>
            <details className={`open${dl.kind === "done" ? " now" : ""}`} open={openIt} onToggle={(e) => setOpenIt((e.target as HTMLDetailsElement).open)}>
              <summary>Then open it in Python or R</summary>
              <div className="sh">
                {langs}
                <Q to="/docs#cells" title="Reading the file" />
              </div>
              <div className="ln">
                <code>{lines.install}</code>
                <Copy text={lines.install} />
              </div>
              <div className="ln" title={lines.note}>
                <code>{lines.read(file)}</code>
                <Copy text={lines.read(file)} />
              </div>
            </details>
            {/* layers and quality ranges are options, not steps everyone takes */}
            <details className="fopts">
              <summary>File options · gene counts, any quality</summary>
              <div className="step">
                <div className="sh">
                  <span>
                    Layers
                    <Q to="/docs/processing#layers" title="What each layer holds" />
                  </span>
                  <i>every gene, in every file</i>
                </div>
                <div className="layers">
                  {LAYERS.map((l) => (
                    <label key={l.key} title={l.gloss}>
                      <input
                        type="checkbox"
                        className="ck"
                        checked={layers.has(l.key)}
                        onChange={() =>
                          setLayers((s) => {
                            const n = new Set(s);
                            if (n.has(l.key)) {
                              if (n.size > 1) n.delete(l.key);
                            } else n.add(l.key);
                            return n;
                          })
                        }
                      />
                      <span className="nm">{l.label}</span>
                      <span className="cv">{l.gloss}</span>
                    </label>
                  ))}
                </div>
                <details className="also">
                  <summary>
                    One zip, a folder for each layer. <span>More in each sample's file</span>
                  </summary>
                  Through Python and R (<code>singlet.load</code>): {FILE_LAYERS.join(", ")}.
                </details>
              </div>
              <div className="step">
                <div className="sh">
                  <span>
                    Quality
                    <Q to="/docs/processing#qc" title="How cells and samples are checked" />
                  </span>
                  <i>{cube.qcBasis === "exact" ? "counted exactly" : cube.qcBasis === "estimate" ? "estimated" : ""}</i>
                </div>
                <p className="qline">Every cell is a called cell.</p>
                {scanOk ? (
                  <>
                    <div className="hd" style={{ marginTop: 8 }}>
                      <span>UMIs per cell</span>
                      <span className="mono" style={{ fontSize: 11 }}>
                        {choices.umi ? `${fmt(choices.umi[0])}–${fmt(choices.umi[1])}` : "any"}
                      </span>
                    </div>
                    <RangeHist edges={umiEdges} cells={umiHist} range={choices.umi} onRange={(r) => setChoices((c) => ({ ...c, umi: r }))} loading={sampleLoading || !sample} height={36} fmtEdge={compact} />
                    <div className="hd" style={{ marginTop: 8 }}>
                      <span>Genes per cell</span>
                      <span className="mono" style={{ fontSize: 11 }}>
                        {choices.genes ? `${fmt(choices.genes[0])}–${fmt(choices.genes[1])}` : "any"}
                      </span>
                    </div>
                    <RangeHist edges={geneEdges} cells={geneHist} range={choices.genes} onRange={(r) => setChoices((c) => ({ ...c, genes: r }))} loading={sampleLoading || !sample} height={36} fmtEdge={compact} />
                    {sample && <p className="tip">Histograms drawn from {fmt(sample.s.length)} sampled cells; counts are the cell index's.</p>}
                  </>
                ) : (
                  <p className="tip">
                    Ranges of UMIs and genes per cell open when your selection has {fmt(MAX_SCAN_SAMPLES)} samples or fewer (now {fmt(rc.samples)}).
                  </p>
                )}
              </div>
            </details>
          </div>
        )}
        {way === "ai" && (
          <div className="wcols">
            <div className="how">
              <div className="hd">
                <b>1. Add singlet.bio to your assistant</b>
              </div>
              <div className="ln">
                <code>{MCP_URL}</code>
                <Copy text={MCP_URL} />
              </div>
              <div className="tabs" role="tablist" aria-label="Assistant">
                {ASSISTANTS.map((a) => (
                  <a key={a.key} role="tab" aria-selected={tab === a.key} className={tab === a.key ? "on" : ""} onClick={() => setTab(a.key)}>
                    <Logo name={a.logo} size={18} />
                    {a.label}
                  </a>
                ))}
              </div>
              <p className="tip">
                {tab === "claude" && "Claude: Settings → Connectors → Add custom connector. Sign in with Google or GitHub when asked."}
                {tab === "chatgpt" && "ChatGPT: Settings → Connectors → Create (developer mode). Sign in with Google or GitHub when asked."}
                {tab === "gemini" && "Gemini CLI: add the URL under mcpServers in settings.json, then sign in when asked."}
                {tab === "cursor" && "Cursor: Settings → MCP → Add new server with this URL, then sign in when asked."}{" "}
                Once per assistant.{" "}
                <Link to="/docs/mcp#setup" className="u">
                  Steps
                </Link>
              </p>
            </div>
            <div className="how">
              <div className="hd">
                <b>2. Paste this, or ask in your own words</b>
                <Copy text={prompt} />
              </div>
              <div className="box pre fx-scroll">{prompt}</div>
            </div>
          </div>
        )}
        {way === "code" && (
          <div className="open code" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
            <div className="sh">
              {langs}
              <Copy text={code} />
            </div>
            <p className="same">
              Reads an API key from <code>SINGLET_API_KEY</code>:{" "}
              {signedIn ? (
                <Link to="/account" className="u">
                  make one on your account page
                </Link>
              ) : (
                <a className="u" role="button" onClick={onGate}>
                  sign in to make one
                </a>
              )}
              .<Q to="/docs#api-keys" title="API keys" />
            </p>
            <pre className="snippet fx-scroll">{code}</pre>
          </div>
        )}
      </div>
    </section>
  );
}

/** The three ways, side by side: what each is and who it suits. Choosing one says what it gives and opens its steps below. */
function Ways({ way, setWay, disabled }: { way: Way; setWay?: (w: Way) => void; disabled?: boolean }) {
  return (
    <div className="ways" role="tablist" aria-label="Ways to get the cells">
      {WAYS.map((w) => (
        <button key={w.key} type="button" role="tab" id={`way-${w.key}-tab`} aria-selected={way === w.key} aria-controls={`way-${w.key}`} className={`way${way === w.key ? " on" : ""}`} disabled={disabled} onClick={() => setWay?.(w.key)}>
          <span className="wi" aria-hidden="true">
            {w.key === "files" ? (
              <Download size={17} />
            ) : w.key === "ai" ? (
              (["claude", "openai", "googlegemini", "cursor"] as const).map((n) => <Logo key={n} name={n} size={16} />)
            ) : (
              (["python", "r"] as const).map((n) => <Logo key={n} name={n} size={16} />)
            )}
          </span>
          <b className="wt">
            <span className="long">{w.title}</span>
            <span className="short">{w.short}</span>
          </b>
        </button>
      ))}
    </div>
  );
}

/** What is set, one chip per field: a chip opens its field in the column, its × checks every box of it again. */
function Chips({ words, unplaced, asked, onOpen, onClear, onReset }: { words: { key: string; title: string; text: string }[]; unplaced: string[]; asked?: boolean; onOpen: (key: string, title: string) => void; onClear: (key: string) => void; onReset?: () => void }) {
  return (
    <span className="chips">
      {!words.length && asked && <span className="nm">Nothing in that matched a box.</span>}
      {words.map((w) => (
        <span key={w.key} className="chip">
          <button type="button" className="chl" title={`${w.title}: ${w.text}`} onClick={() => onOpen(w.key, w.title)}>
            <b>{w.title}</b> {w.text}
          </button>
          <button type="button" className="cx" aria-label={`Clear ${w.title.toLowerCase()}`} title="Check every box of it" onClick={() => onClear(w.key)}>
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </span>
      ))}
      {unplaced.length > 0 && <span className="nm">Not matched: {unplaced.join("; ")}</span>}
      {onReset && (
        <a className="u reset" role="button" onClick={onReset}>
          Check every box
        </a>
      )}
    </span>
  );
}

/** What the chosen way gives and what it needs, once, above its steps. */
function WayIntro({ way }: { way: Way }) {
  const w = WAYS.find((x) => x.key === way)!;
  return (
    <p className="wayi">
      {w.body} <span className="wn">{w.need}</span>
    </p>
  );
}

const compact = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));
