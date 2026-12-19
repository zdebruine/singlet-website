import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Columns2, Download, Plus } from "lucide-react";
import { LIMITS } from "../../functions/_shared/product-limits";
import { useAuth } from "@/components/auth/AuthProvider";
import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import type { CountedContrast } from "@/components/find/Contrasts";
import { Clearing } from "@/components/find/Clearing";
import { clearFilter, filterOf, setFilters, titleOf, type Edit } from "@/components/find/Filters";
import { Groups, Letter, type Focus } from "@/components/find/Groups";
import { Rail } from "@/components/find/Rail";
import { BALANCED, GetCells, WAYS, type Planned, type Way } from "@/components/find/GetCells";
import { fmt, fmtK, Num, SearchMark } from "@/components/find/parts";
import type { Counted } from "@/components/find/StudySamples";
import { StudyTable } from "@/components/find/StudyTable";
import { useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { loadAtlas } from "@/lib/atlas";
import { snapshotView, type Snapshot } from "@/lib/atlas-snapshot";
import { choiceParams, choicesFrom, hasLink, withChoices } from "@/lib/choice-link";
import { describeFields, whereToChoices, type FilterInfo } from "@/lib/choices";
import { contrastField, contrastLimit, contrastParams, contrastsFrom, emptySide, endContrasts, fromAnswer, fromSamples, hasChoices, merge, nextContrast, readPairs, sideName, startContrast, type Contrast, type SideKey } from "@/lib/contrasts";
import { ABSENCE, absenceLabel, Cube, estimateQc, exactQc, FIELDS, NONE, noChoices, relaxHints, type Choices, type CubeWire, type Recount, type Tally } from "@/lib/cube";
import { offeredExamples } from "@/lib/examples";
import { filterTree, type FilterNode } from "@/lib/filter-tree";
import { aiSearches, ask, cellSample, downloads, FindError, FREE_AI_SEARCHES, FREE_DOWNLOADS, rangeCount, recurringSides } from "@/lib/find-api";
import type { Take } from "@/lib/plan";
import SNAPSHOT from "@/generated/atlas-snapshot.json";
import "@/styles/palette.css";
import "@/styles/finder.css";
import "@/styles/clearing-shared.css";
import "@/styles/clearing.css";

// The search page is the product. It opens on every cell of the atlas with a bar of filters, nothing set: first from the counts made
// at build time (src/lib/atlas-snapshot.ts), so the page is whole at once, then from the atlas itself (src/lib/atlas.ts), which
// recounts in the browser (src/lib/cube.ts) so a click costs no request. A question is read by the API into the same filters
// (src/lib/choices.ts), or into comparisons, A against B (src/lib/contrasts.ts); it stays in the box, and editing it asks again. The
// cells are then downloaded, handed to an AI assistant, or loaded from a script (src/components/find/GetCells.tsx).

/** Above this many samples the UMI and gene filters are closed (the cell index would scan too much for a click). */
const MAX_SCAN_SAMPLES = 1500;
/** The longest question the API reads. */
const MAX_Q = 500;

const snapshot = SNAPSHOT as unknown as Snapshot;
const EXAMPLES = offeredExamples(snapshot.examples);
/** The fields whose value names the type-ahead finishes. */
const VOCAB_FIELDS = ["cell_type", "tissue", "disease", "organism", "sex", "assay", "sample_source", "development_stage", "perturbation_agent", "cell_line", "donor_status"];
/** Words a description is written with that are not value names. */
const EXTRA_WORDS = ["human", "mouse", "healthy", "donors", "patients", "without", "excluding", "versus", "compared"];

/** What the page holds: the filters in the bar, and the comparisons under it. */
interface Held {
  shared: Choices;
  pairs: Contrast[];
  active: number;
}
const bare = (): Held => ({ shared: noChoices(), pairs: [], active: 0 });

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** One field's missing cells, said as what they are: "70M cells have no tissue stated and are left out." */
function absenceSentence(field: string, title: string, cells: number): string {
  const t = title.toLowerCase();
  const kind = ABSENCE[field]?.kind;
  const n = fmtK(cells);
  if (kind === "na") return `${n} cells are ${absenceLabel(field)} and are left out.`;
  return `${n} cells have no ${t} ${kind === "uncalled" ? "called" : "stated"} and are left out.`;
}

/** The fields with something set in them, in the bar's order. */
export function activeFields(c: Choices): string[] {
  return setFilters(c)
    .filter((k) => k !== "studies" && k !== "keep")
    .flatMap((k) => (k === "development_stage" ? [...(c.age || c.noAge ? ["age"] : []), ...(c.out[k]?.size ? [k] : [])] : [k]));
}

export default function Find() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading: signingIn, openSignIn } = useAuth();
  const q = (params.get("q") ?? "").trim().slice(0, MAX_Q);
  const example = q ? EXAMPLES.find((e) => e.q === q) : undefined;
  // a row of /contrasts, opened here: its key and the covariates it holds fixed
  const recurring = params.get("contrast") ?? "";
  const hold = params.get("hold") ?? "";
  // an address that carries choices of its own (src/lib/choice-link.ts): they win over what the question would set
  const linked = hasLink(params);
  const address = params.toString();
  const max = contrastLimit(!!user);
  // the box holds the question asked; editing it and pressing Enter asks again
  const [text, setText] = useState(q);
  const [gate, setGate] = useState<null | "search" | "download">(null);
  useEffect(() => setText(q), [q]);
  usePageMeta({ path: q ? `/search?${new URLSearchParams({ q })}` : "/", title: q || (recurring ? "Compare cells" : "Search every cell") });

  const [loaded, setLoaded] = useState(0);
  const atlasQ = useQuery({ queryKey: ["atlas"], queryFn: ({ signal }) => loadAtlas(signal, setLoaded), staleTime: Infinity, gcTime: Infinity, retry: 3, retryDelay: (n) => 800 * 2 ** n });
  const cube = useMemo(() => (atlasQ.data ? new Cube(atlasQ.data.atlas as unknown as CubeWire) : null), [atlasQ.data]);
  const readQ = useQuery({
    queryKey: ["read", q],
    queryFn: ({ signal }) => ask({ q, ai: true, cube: false }, signal),
    enabled: !!q && !example?.where && !linked,
    staleTime: 300_000,
    retry: false,
  });
  const recurringQ = useQuery({ queryKey: ["contrast-sides", recurring, hold], queryFn: ({ signal }) => recurringSides(recurring, hold, signal), enabled: !!recurring && !q, staleTime: 300_000, retry: false });
  // a comparison given as lists of samples: an example's, or a recurring contrast's
  const samples = q ? (example?.groups ? { groups: example.groups, equal: example.equal } : undefined) : recurringQ.data;
  const named = useMemo(() => (cube && samples ? fromSamples(cube, samples, 1) : null), [cube, samples]);

  const [held, setHeld] = useState<Held>(bare);
  // whose filters the rail sets (the shared ones, or one group's), and the filter open in it
  const [focus, setFocus] = useState<Focus>({ id: null, side: "a" });
  const [railOpen, setRailOpen] = useState<string | null>(null);
  const [railShown, setRailShown] = useState(false);
  const [said, setSaid] = useState<{ q: string; nothing: boolean; unplaced: string[]; notes?: string[] } | null>(null);
  /** comparisons the question or the link held past the limit */
  const [more, setMore] = useState(0);
  const [again, setAgain] = useState(0);
  // a question's filter (or a comparison's samples, or the choices an address carries) becomes choices once the atlas and the answer
  // are here: once per address, or when asked again. `wrote` is the address this page wrote itself for choices it already holds.
  const applied = useRef<string | null>(null);
  const wrote = useRef<string | null>(null);
  // what the question or the comparison set by itself, as an address says it: choices that differ from it go in the address
  const asked = useRef<string | null>("");
  // the choices as the address brought them: it is not rewritten until one of them changes (it may hold more than fits here)
  const arrived = useRef<Held | null>(null);
  const own = useCallback((h: Held) => (cube ? new URLSearchParams([...choiceParams(cube, h.shared), ...contrastParams(cube, h.pairs, h.active, named)]) : new URLSearchParams()), [cube, named]);
  useEffect(() => {
    const key = `${address}|${again}`;
    if (!cube || applied.current === key) return;
    if (wrote.current === address) {
      wrote.current = null;
      applied.current = key;
      return;
    }
    wrote.current = null;
    const set = (h: Held, beyond = 0) => {
      arrived.current = h;
      setHeld(h);
      setMore(beyond);
      setRailOpen(null);
      setFocus({ id: null, side: "a" });
    };
    const limited = (shared: Choices, all: Contrast[]): [Held, number] => {
      const pairs = all.slice(0, max);
      return [{ shared, pairs, active: pairs[0]?.id ?? 0 }, all.length - pairs.length];
    };
    if (linked || !q) {
      // how many comparisons a link may open depends on the account
      if (linked && signingIn && [...params.keys()].some((k) => /^c(?:[3-9]|\d\d)\./.test(k))) return;
      if (recurring && !q && !named && !recurringQ.error) return;
      const first = applied.current === null;
      applied.current = key;
      asked.current = q ? null : "";
      if (linked) {
        const r = contrastsFrom(cube, params, max, named);
        set({ shared: choicesFrom(cube, params), pairs: r.contrasts, active: r.active }, r.more);
      } else if (named) {
        const h = { shared: noChoices(), pairs: [named], active: named.id };
        asked.current = own(h).toString();
        set(h);
      } else if (!first) set(bare());
      setSaid(q ? { q, nothing: false, unplaced: [] } : null);
      return;
    }
    let h: Held;
    let beyond = 0;
    let unplaced: string[] = [];
    let notes: string[] = [];
    if (named) h = { shared: noChoices(), pairs: [named], active: named.id };
    else if (example?.where) h = { ...bare(), shared: whereToChoices(example.where, [], cube).choices };
    else if (readQ.data) {
      const { answer } = readQ.data;
      if (readPairs(answer).length) {
        const r = fromAnswer(cube, answer);
        [h, beyond] = limited(r.shared, r.contrasts);
        unplaced = r.unplaced;
      } else {
        const r = whereToChoices(answer.query.where, answer.filters as FilterInfo[], cube);
        h = { ...bare(), shared: r.choices };
        unplaced = r.unplaced;
      }
      // every word of the question is used or shown: the words the reading could not place are shown with what the filters cannot hold
      unplaced = [...unplaced, ...(answer.question?.unparsed ?? [])].filter((w) => !BALANCED.test(w));
      // a species the atlas does not hold is said in full, in place of "not matched"
      notes = (answer.question?.notes ?? []).filter((n) => /^The atlas holds /.test(n));
      unplaced = unplaced.filter((w) => !notes.some((n) => n.includes(`"${w}"`)));
    } else return;
    applied.current = key;
    asked.current = own(h).toString();
    set(h, beyond);
    setSaid({ q, nothing: !h.pairs.length && !hasChoices(h.shared), unplaced, notes });
  }, [cube, q, readQ.data, example, again, address, params, linked, recurring, recurringQ.error, named, own, max, signingIn]);
  // the choices go in the address as they are made, in place, so a reload or a copied link opens the same cells
  const settled = useDebounced(held, 300);
  useEffect(() => {
    if (!cube || settled !== held || settled === arrived.current || applied.current !== `${address}|${again}`) return;
    const mine = own(settled);
    const next = withChoices(params, mine.toString() === asked.current ? null : mine).toString();
    if (next === address) return;
    wrote.current = next;
    navigate({ search: next ? `?${next}` : "" }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  // ── counts ──────────────────────────────────────────────────────────────────

  const [qcTick, setQcTick] = useState(0);
  // a click checks its box at once; the recount, which takes longer, follows
  const counted = useDeferredValue(held);
  const openId = focus.id;
  const openSide = focus.side;
  // the rail counts the cells of what it sets: the shared filters, or one group's
  const target = useMemo(() => {
    const x = openId === null ? undefined : counted.pairs.find((p) => p.id === openId);
    return x ? merge(counted.shared, x[openSide].c) : counted.shared;
  }, [counted, openId, openSide]);
  // qcTick: the per-cell range shares inside the cube changed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rc = useMemo<Recount | null>(() => (cube ? cube.recount(target) : null), [cube, target, qcTick]);
  const tallies = useRef(new WeakMap<Choices, { shared: Choices; tick: number; t: Tally; all: Tally }>());
  const counts = useMemo(() => {
    const out = new Map<number, CountedContrast & { all: { a: Tally; b: Tally } }>();
    if (!cube) return out;
    const tally = (side: Choices) => {
      const hit = tallies.current.get(side);
      if (hit && hit.shared === counted.shared && hit.tick === qcTick) return hit;
      const c = merge(counted.shared, side);
      const t = cube.tally(c);
      const v = { shared: counted.shared, tick: qcTick, t, all: c.studies.size ? cube.tally({ ...c, studies: new Set() }) : t };
      tallies.current.set(side, v);
      return v;
    };
    for (const x of counted.pairs) {
      const a = tally(x.a.c);
      const b = tally(x.b.c);
      const st = cube.w.samples.study;
      const inA = new Set<number>();
      const both = new Set<number>();
      a.t.perSample.forEach((n, i) => n > 0 && inA.add(st[i]));
      b.t.perSample.forEach((n, i) => n > 0 && inA.has(st[i]) && both.add(st[i]));
      out.set(x.id, { a: a.t, b: b.t, both: both.size, all: { a: a.all, b: b.all } });
    }
    return out;
  }, [cube, counted, qcTick]);
  const at = counted.pairs.findIndex((x) => x.id === counted.active);
  const shown = counted.pairs[at] ?? counted.pairs[0] ?? null;
  const pairCounts = shown ? counts.get(shown.id) : undefined;

  // until the atlas is here, the page is drawn from the counts made at build time
  const snap = useMemo(() => snapshotView(snapshot), []);
  const sharedRc = rc && target === counted.shared ? rc : null;
  const totals = useMemo<Tally>(() => sharedRc ?? (cube ? cube.tally(counted.shared) : snap.rc), [sharedRc, cube, counted.shared, snap]);
  // The cell index behind the filters is rebuilt once a day, so it trails the shipped catalog. With nothing chosen the headline is
  // the atlas itself, and quotes the live catalog totals (the same source as every other page) when they are ahead of the index.
  const live = useCorpusStats();
  const touched = hasChoices(held.shared) || held.pairs.length > 0;
  const wholeAtlas = !q && !recurring && !linked && !touched;
  const head = wholeAtlas && live ? { cells: Math.max(totals.cells, live.cells_in_files), samples: Math.max(totals.samples, live.samples_in_files), studies: Math.max(totals.studies, live.studies_with_files) } : totals;
  // the whole atlas with nothing chosen: the order of every panel's values, and the scale of the age and year charts
  const atlasRc = useMemo(() => (cube ? cube.recount(noChoices()) : null), [cube]);
  const trees = useRef(new Map<string, FilterNode[]>());
  useEffect(() => {
    trees.current = new Map();
  }, [cube]);
  const tree = useCallback(
    (field: string) => {
      const hit = trees.current.get(field);
      if (hit || !cube || !atlasRc) return hit ?? [];
      const t = filterTree(cube, field, atlasRc);
      trees.current.set(field, t);
      return t;
    },
    [cube, atlasRc]
  );
  // timings, for the benchmark walks (window.__findTimings)
  useEffect(() => {
    if (!rc) return;
    const w = window as unknown as { __findTimings?: { recount: number[]; atlas?: { ms: number; bytes: number } } };
    w.__findTimings ??= { recount: [] };
    w.__findTimings.recount.push(rc.ms);
    if (atlasQ.data) w.__findTimings.atlas = { ms: atlasQ.data.ms, bytes: atlasQ.data.bytes };
  }, [rc, atlasQ.data]);

  // the samples in play, for the UMI and gene charts and the exact range counts (only when there are few enough)
  const inPlay = useMemo(() => {
    if (!cube) return [];
    const per = counts.size ? [...counts.values()].flatMap((c) => [c.a.perSample, c.b.perSample]) : [totals.perSample];
    return cube.w.samples.gsm.filter((_, i) => per.some((p) => p[i] > 0));
  }, [cube, counts, totals]);
  const scanKey = inPlay.length > 0 && inPlay.length <= MAX_SCAN_SAMPLES ? inPlay.join(",") : "";
  const scanSettled = useDebounced(scanKey, 500);
  const scan = useMemo(() => (scanSettled ? { samples: scanSettled.split(",") } : null), [scanSettled]);
  const { umi, genes } = held.shared;
  const ranges = !!(umi || genes) || railOpen === "umi" || railOpen === "genes";
  const sampleQ = useQuery({
    queryKey: ["find-sample", cube?.w.index_version, scanSettled],
    queryFn: ({ signal }) => cellSample(cube!.w, scan, signal),
    enabled: !!cube && !!scan && ranges,
    staleTime: 600_000,
    retry: 1,
  });
  const sample = scan ? (sampleQ.data?.sample ?? null) : null;

  // per-cell ranges: estimate at once from the sample, then the exact count from the cell index
  const qcReq = useRef(0);
  useEffect(() => {
    if (!cube) return;
    if ((!umi && !genes) || !scan) {
      if (cube.qcBasis !== "none") {
        cube.qc.fill(1);
        cube.qcBasis = "none";
        setQcTick((t) => t + 1);
      }
      return;
    }
    if (sample) {
      cube.qc = estimateQc(cube, sample, umi, genes);
      cube.qcBasis = "estimate";
      setQcTick((t) => t + 1);
    }
    const id = ++qcReq.current;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      rangeCount(cube.w, scan, umi, genes, ctl.signal)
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
  }, [cube, sample, scan, umi, genes]);

  // ── what a click does ───────────────────────────────────────────────────────

  /** Ask: a new search from what is in the box (the same question again resets the filters to what it set). */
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
    setHeld(bare());
    setSaid(null);
    setMore(0);
    setRailOpen(null);
    setFocus({ id: null, side: "a" });
    setText("");
    if (q || recurring) navigate(q ? "/" : "/search");
  };
  const editShared: Edit = (f) => setHeld((h) => ({ ...h, shared: f(h.shared) }));
  const editSide =
    (id: number, side: SideKey): Edit =>
    (f) =>
      setHeld((h) => ({ ...h, pairs: h.pairs.map((x) => (x.id === id ? { ...x, [side]: { ...x[side], c: f(x[side].c) } } : x)) }));
  const compare = () => {
    if (!cube) return;
    const id = Math.max(0, ...held.pairs.map((x) => x.id)) + 1;
    if (!held.pairs.length) {
      const r = startContrast(cube, held.shared, id);
      setHeld({ shared: r.shared, pairs: [r.contrast], active: id });
      const side = !hasChoices(r.contrast.a.c) ? "a" : !hasChoices(r.contrast.b.c) ? "b" : "b";
      setFocus({ id, side });
      setRailOpen(contrastField(r.contrast));
      setRailShown(true);
      return;
    }
    const x = nextContrast(held.pairs[held.pairs.length - 1], id);
    setHeld((h) => ({ ...h, pairs: [...h.pairs, x], active: id }));
    setFocus({ id, side: "a" });
    setRailOpen(contrastField(held.pairs[held.pairs.length - 1]));
  };
  const remove = (id: number) => {
    setRailOpen(null);
    setFocus({ id: null, side: "a" });
    setHeld((h) => {
      const x = h.pairs.find((p) => p.id === id);
      const pairs = h.pairs.filter((p) => p.id !== id);
      if (!pairs.length && x) return { shared: endContrasts(h.shared, x), pairs, active: 0 };
      return { ...h, pairs, active: h.active === id ? pairs[0].id : h.active };
    });
  };
  const toggleStudy = (i: number) =>
    editShared((c) => {
      const s = new Set(c.studies);
      if (s.has(i)) s.delete(i);
      else s.add(i);
      return { ...c, studies: s };
    });

  // the ways to take the cells, and the layers of every download (the panel's and each sample's)
  const [way, setWay] = useState<Way | null>(null);
  const [layers, setLayers] = useState<Set<string>>(new Set(["counts"]));
  const gateDownload = () => {
    if (!user && downloads.count() >= FREE_DOWNLOADS) {
      setGate("download");
      return true;
    }
    return false;
  };
  const signIn = () => openSignIn({ reason: "cells" });
  // what the download panel would take as it stands: the count on the page's one primary button
  const [planned, setPlanned] = useState<Planned | null>(null);

  // ── what is drawn ───────────────────────────────────────────────────────────

  const names = (x: Contrast): [string, string] => (cube ? [sideName(cube, x.a, "A"), sideName(cube, x.b, "B")] : ["A", "B"]);
  const sets = useMemo<Counted[]>(() => {
    if (!cube) return [];
    if (shown && pairCounts) return [{ choices: merge(counted.shared, shown.a.c), per: pairCounts.all.a.perSample as Float64Array }, { choices: merge(counted.shared, shown.b.c), per: pairCounts.all.b.perSample as Float64Array }];
    const all = counted.shared.studies.size ? cube.tally({ ...counted.shared, studies: new Set() }) : totals;
    return [{ choices: counted.shared, per: all.perSample as Float64Array }];
  }, [cube, counted.shared, shown, pairCounts, totals]);
  const takes = useMemo<Take[]>(() => {
    if (!cube) return [];
    if (!shown || !pairCounts) return [{ name: "cells", choices: counted.shared, t: totals }];
    const [a, b] = [sideName(cube, shown.a, "A"), sideName(cube, shown.b, "B")];
    return [
      { name: a, choices: merge(counted.shared, shown.a.c), t: pairCounts.a },
      { name: a === b ? `${b} (B)` : b, choices: merge(counted.shared, shown.b.c), t: pairCounts.b },
    ];
  }, [cube, counted.shared, shown, pairCounts, totals]);

  const reading = !!q && !example?.where && readQ.isFetching;
  const waiting = !!q && said?.q !== q && !readQ.error; // asked, and the filters are not yet set for it
  const err = readQ.error as FindError | null;
  // the whole atlas's counts are not the answer to a question, a comparison or a link that is still being read
  const counting = !atlasQ.error && ((!!q && !linked && waiting) || (!cube && !wholeAtlas) || (!!recurring && !q && !named && !recurringQ.error));
  // what the choices leave out because the value is missing: said once, near the total
  const excluded = (sharedRc && !held.pairs.length ? FIELDS.filter((f) => counted.shared.out[f.key]?.has(NONE)).map((f) => ({ f, cells: (sharedRc.fields[f.key] ?? []).find((v) => v.key === NONE)?.cells ?? 0 })) : []).filter((x) => x.cells > 0).sort((a, b) => b.cells - a.cells);
  const hints = useMemo(() => (cube && sharedRc && !counted.pairs.length && sharedRc.cells === 0 ? relaxHints(cube, counted.shared) : []), [cube, sharedRc, counted]);
  const closed = (umi || genes) && cube && !scanKey && !counting;

  // the words the type-ahead finishes: every value name of the fields people describe cells by, most cells first
  const vocab = useMemo(() => {
    if (!cube || !atlasRc) return EXTRA_WORDS;
    const seen = new Map<string, number>();
    const walk = (ns: FilterNode[], depth: number) => {
      for (const n of ns) {
        if (n.none) continue;
        const k = n.label.trim();
        if (k && (seen.get(k) ?? -1) < n.atlas) seen.set(k, n.atlas);
        if (depth < 4) walk(n.kids, depth + 1);
      }
    };
    for (const f of VOCAB_FIELDS) walk(tree(f), 0);
    return [...EXTRA_WORDS, ...[...seen.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)];
  }, [cube, atlasRc, tree]);

  // what the rail sets: the shared filters, or one group's
  const focusPair = focus.id !== null ? held.pairs.find((x) => x.id === focus.id) : undefined;
  const railChoices = focusPair ? focusPair[focus.side].c : held.shared;
  const railEdit = focusPair ? editSide(focusPair.id, focus.side) : editShared;
  const openFilter = (field: string) => {
    setFocus({ id: null, side: "a" });
    setRailOpen(filterOf(field));
    setRailShown(true);
    if (window.matchMedia?.("(max-width:900px)").matches) setTimeout(() => document.getElementById("rail")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  const terms = cube ? describeFields(cube, held.shared, 2, sharedRc ?? undefined) : [];
  const dropTerm = (key: string) => editShared((c) => (key === "age" ? { ...c, age: null, noAge: false } : clearFilter(c, key)));
  const nSet = setFilters(railChoices).length;
  // the primary action: it opens the download panel, where the amount and the layers are chosen
  const matching = takes.reduce((a, t) => a + t.t.cells, 0);
  const canDownload = !!cube && !counting && !!planned?.ok && planned.cells > 0;
  const downloadButton = (note: boolean) => (
    <>
      <button type="button" className="dl" disabled={!canDownload} aria-haspopup="dialog" aria-describedby={note ? "dl-note" : undefined} onClick={() => setWay("files")}>
        <Download size={17} aria-hidden="true" />
        <span>{!cube || counting || !planned ? "Download cells" : canDownload ? <>Download {fmt(planned.cells)} cells</> : takes.length === 2 ? "Both groups need cells" : "No cells to download"}</span>
      </button>
      {note && (
      <p className="dln" id="dl-note">
        {!cube || counting || !planned
          ? "Counts and labels in a zip"
          : !canDownload
            ? "Change a filter to bring cells back."
            : planned.locked
              ? `More than ${fmt(LIMITS.downloadCells.signedOut)} cells needs a free account.`
              : planned.cells < matching
                ? `A sample of ${wholeAtlas ? "the whole atlas" : `the ${fmt(matching)} that match`}. Choose the amount in the next step.`
                : "Every matching cell, with counts and labels in a zip."}
      </p>
      )}
    </>
  );
  const toStudies = () => document.getElementById("studies")?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="min-h-screen flex flex-col">
      <a href="#found" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-3">
        Skip to the cells found
      </a>
      <Navbar />
      <div className="fx cl flex-1">
        <main>
          <h1 className="sr-only">Search cells</h1>
          <section className={`band${q || touched ? "" : " empty"}`} aria-label="Describe the cells">
            <div className="frame">
              <Clearing value={text} asked={q} onChange={setText} onSubmit={() => submit()} busy={reading} vocab={vocab} big={!q && !touched} />
              <div className="under" aria-live="polite">
                {!q && !touched ? null : err && q ? (
                  <p className="err">That did not read: {err.message}</p>
                ) : q && waiting ? (
                  <p className="wait">
                    <SearchMark size={12} busy />
                    {reading ? "Reading your description…" : "Setting the filters…"}
                  </p>
                ) : recurring && !q && recurringQ.error ? (
                  <p className="err">
                    That comparison is not listed any more. <Link to="/contrasts">See the current ones</Link>
                  </p>
                ) : recurring && !q && !named ? (
                  <p className="wait">
                    <SearchMark size={12} busy />
                    Opening the comparison…
                  </p>
                ) : (
                  <>
                    <p className="readas">
                      <span className="rl">{q ? "Read as" : "Showing"}</span>
                      <span className="rs">
                        {terms.length ? (
                          terms.map((w, i) => (
                            <span key={w.key} className="term">
                              {i > 0 && <span className="sep">·</span>}
                              <span className="tk">{w.key === "age" ? "age" : w.title.toLowerCase()}</span>{" "}
                              <button type="button" className="tv" title={`Change ${w.title.toLowerCase()}`} onClick={() => (w.key === "studies" ? toStudies() : w.key !== "keep" && openFilter(w.key))}>
                                {w.text}
                              </button>
                              <button type="button" className="tx" aria-label={`Remove ${w.title.toLowerCase()} ${w.text}`} title="Remove" onClick={() => dropTerm(w.key)}>
                                ×
                              </button>
                            </span>
                          ))
                        ) : (
                          <span className="faint">every cell{held.pairs.length ? "" : said?.nothing ? ": nothing in that matched a filter" : ""}</span>
                        )}
                        {held.pairs.length > 0 && <span className="faint">, in {held.pairs.length > 1 ? `${held.pairs.length} comparisons` : "two groups"} below</span>}
                      </span>
                    </p>
                    {(!!said?.unplaced.length || !!said?.notes?.length || more > 0) && (
                      <p className="faint">
                        {!!said?.unplaced.length && <>Not used: {said.unplaced.map((w) => `“${w}”`).join(", ")}. </>}
                        {said?.notes?.join(" ")} {more > 0 && `${plural(more, "more comparison does", "more comparisons do")} not fit.`}
                      </p>
                    )}
                    {q && <p className="faint">Select a term to change it in the filters, or × to remove it. Edit the description and press Return to read it again.</p>}
                  </>
                )}
              </div>
            </div>
          </section>

          <div className="frame body">
            <div className="lcol">
            <div className="dlw">{downloadButton(true)}</div>
            <button type="button" className="railtoggle" aria-expanded={railShown} aria-controls="rail" onClick={() => setRailShown((s) => !s)}>
              Filters{nSet ? ` · ${nSet} set` : ""}
              <span aria-hidden="true">{railShown ? "−" : "+"}</span>
            </button>
            <div id="rail" className={`railw${railShown ? " shown" : ""}`}>
              <Rail
                key={`${focusPair ? focusPair.id : "s"}-${focus.side}`}
                cube={cube}
                atlas={atlasRc}
                rc={rc}
                choices={railChoices}
                edit={railEdit}
                tree={tree}
                open={railOpen}
                setOpen={setRailOpen}
                hide={focusPair ? ["umi", "genes"] : undefined}
                loaded={loaded}
                failed={!!atlasQ.error}
                quality={{ sample, loading: sampleQ.isLoading || scanKey !== scanSettled, ok: !!scanKey, max: MAX_SCAN_SAMPLES, samples: inPlay.length }}
                heading={
                  focusPair ? (
                    <>
                      Filters for <Letter side={focus.side} />
                    </>
                  ) : held.pairs.length ? (
                    "Filters for both groups"
                  ) : (
                    "Filters"
                  )
                }
                note={
                  focusPair
                    ? `A choice here changes ${focus.side.toUpperCase()} only, at once.`
                    : "A choice here applies at once. The shading behind each filter is the share of cells that have a value."
                }
              />
            </div>
            </div>

            <div className="results">
              {cube && (
                <Groups
                  cube={cube}
                  shared={held.shared}
                  xs={held.pairs}
                  counts={counts}
                  active={held.active}
                  focus={focusPair ? focus : { id: null, side: "a" }}
                  max={max}
                  signedIn={!!user}
                  onFocus={(f) => {
                    setFocus(f);
                    if (f.id !== null) setHeld((h) => (h.active === f.id ? h : { ...h, active: f.id! }));
                    setRailShown(true);
                  }}
                  onSwap={(id) => setHeld((h) => ({ ...h, pairs: h.pairs.map((x) => (x.id === id ? { ...x, a: x.b, b: x.a } : x)) }))}
                  onRemove={remove}
                  onAdd={compare}
                  onSignIn={signIn}
                />
              )}

              <div className={`strip${shown ? " two" : ""}`} id="found" aria-busy={counting}>
                {/* with a comparison, each group's numbers stand once, on its own line above */}
                <div className="tot">
                  {shown && pairCounts ? null : counting ? (
                    <span className="n" aria-label="Counting">
                      …
                    </span>
                  ) : (
                    <span className="side">
                      <Num className="n" value={head.cells} />
                      <span className="of">
                        cells · {plural(head.samples, "sample", "samples")} · {plural(head.studies, "study", "studies")}
                      </span>
                    </span>
                  )}
                  {!cube &&
                    (atlasQ.error ? (
                      <span className="load err">The atlas did not load: {(atlasQ.error as Error).message}</span>
                    ) : (
                      <span className="load" title="The page counts every choice in your browser once the atlas is here">
                        <SearchMark size={12} busy />
                        Loading the atlas · {Math.round(loaded * 100)}%
                      </span>
                    ))}
                </div>
                {(touched || q || recurring) && (
                  <button type="button" className="lnk clr" onClick={startOver}>
                    Clear all
                  </button>
                )}
              </div>
              <div className="acts" role="group" aria-label="More ways to use these cells">
                {WAYS.filter((w) => w.key !== "files").map((w) => (
                  <button key={w.key} type="button" className="ac" disabled={!cube} aria-haspopup="dialog" onClick={() => setWay(w.key)}>
                    <span className="aci">{w.icon}</span>
                    <span className="acx">
                      <b>{w.title}</b>
                      <small>{w.sub}</small>
                    </span>
                    <ChevronRight className="acg" size={16} aria-hidden="true" />
                  </button>
                ))}
                {!held.pairs.length && (
                  <button type="button" className="ac" disabled={!cube} onClick={compare}>
                    <span className="aci">
                      <Columns2 size={18} aria-hidden="true" />
                    </span>
                    <span className="acx">
                      <b>Compare with another group</b>
                      <small>Add a second group, A against B</small>
                    </span>
                    <Plus className="acg" size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              {(excluded.length > 0 || hints.length > 0 || closed || cube?.qcBasis === "estimate" || (shown && pairCounts && (!pairCounts.a.cells || !pairCounts.b.cells))) && (
                <p className="hint" aria-live="polite">
                  {cube?.qcBasis === "estimate" && "The count is an estimate until every cell has been read. "}
                  {closed && `The range of UMIs or genes is not used yet: it needs ${fmt(MAX_SCAN_SAMPLES)} samples or fewer, and there are ${fmt(inPlay.length)}. `}
                  {excluded.slice(0, 2).map((x) => `${absenceSentence(x.f.key, x.f.title, x.cells)} `)}
                  {excluded.length > 2 && `${excluded.length - 2} more filters leave out cells with no value. `}
                  {hints.length > 0 && (
                    <>
                      No cells match every filter. You could allow{" "}
                      {hints.map((h, i) => (
                        <span key={h.what}>
                          {i > 0 && (i === hints.length - 1 ? " or " : ", ")}
                          <button type="button" className="lnk" onClick={() => editShared((c) => h.apply(c))}>
                            {h.what}
                          </button>{" "}
                          ({fmtK(h.cells)} cells)
                        </span>
                      ))}
                      .
                    </>
                  )}
                  {shown && pairCounts && (!pairCounts.a.cells || !pairCounts.b.cells) && `${!pairCounts.a.cells ? (!pairCounts.b.cells ? "Neither group has" : "Group A has no") : "Group B has no"} cells with these filters. Clear one to bring some back.`}
                </p>
              )}

              <StudyTable cube={cube} snap={{ rows: snap.rc.studyRows, total: snapshot.nStudyRows }} sets={sets} out={counted.shared.studies} onToggle={toggleStudy} layers={layers} gated={gateDownload} />
            </div>
          </div>
        </main>
        <div className="phoneget">
          {downloadButton(false)}
        </div>
        {cube && (
          <GetCells
            open={way}
            setOpen={setWay}
            cube={cube}
            rc={sharedRc ?? { ...(rc as Recount), ...totals }}
            shared={counted.shared}
            contrasts={counted.pairs.flatMap((x) => {
              const n = counts.get(x.id);
              const [a, b] = names(x);
              return n ? [{ x, said: { a: { name: a, c: x.a.c, cells: n.a.cells }, b: { name: b, c: x.b.c, cells: n.b.cells } } }] : [];
            })}
            takes={takes}
            nth={counted.pairs.length > 1 ? Math.max(0, at) + 1 : null}
            question={q}
            equalAsked={samples?.equal}
            signedIn={!!user}
            onSignIn={signIn}
            gated={gateDownload}
            layers={layers}
            setLayers={setLayers}
            onPlan={setPlanned}
          />
        )}
        {gate && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="gate-h" onClick={() => setGate(null)}>
            <div onClick={(e) => e.stopPropagation()}>
              <h4 id="gate-h">{gate === "search" ? "Sign in to keep asking" : "Sign in to keep downloading"}</h4>
              <p>{gate === "search" ? "An account is free. Every filter on the page still works without one." : "An account is free."}</p>
              <div className="row">
                <button type="button" className="bt" onClick={() => setGate(null)}>
                  Not now
                </button>
                <button type="button" className="bt k" onClick={() => (setGate(null), openSignIn({ reason: gate === "download" ? "downloads" : gate }))}>
                  Sign in
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <Footer />
    </div>
  );
}
