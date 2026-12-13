import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { useAuth } from "@/components/auth/AuthProvider";
import { Logo as SiteLogo } from "@/components/Logo";
import { Check, checkedFirst, Copy, fmt, fmtK, Logo, Num, Panel, Prompt, Q, RangeHist, Row, SearchMark, TreePanel } from "@/components/find/parts";
import { usePageMeta } from "@/hooks/usePageMeta";
import { loadAtlas } from "@/lib/atlas";
import { snapshotView, type Snapshot } from "@/lib/atlas-snapshot";
import { choicesWhere, describeChoices, scoped, whereToChoices } from "@/lib/choices";
import { AGE_BINS, AGE_TOP, ageText, cellHist, Cube, estimateQc, exactQc, FIELDS, logBins, NONE, noChoices, planParts, relaxHints, type CellSample, type Choices, type CubeWire, type Recount, type StudyRow } from "@/lib/cube";
import { aiSearches, ask, cellSample, downloadPart, downloads, FILE_LAYERS, FindError, fitParts, FREE_AI_SEARCHES, FREE_DOWNLOADS, LAYERS, overBudget, rangeCount, saveBlob, SIGNED_OUT_CELLS, splitPart, type Part } from "@/lib/find-api";
import { GITHUB_REPO } from "@/lib/install-snippets";
import { mergeInWorker } from "@/lib/merge-zip";
import { MCP_URL } from "@/lib/mcp-snippets";
import SNAPSHOT from "@/generated/atlas-snapshot.json";
import "@/styles/finder.css";

// The search page is the product. It opens on every cell of the atlas with every value of every field a checkbox: first from
// the counts made at build time (src/lib/atlas-snapshot.ts), so the page is whole at once, then from the atlas itself
// (src/lib/atlas.ts), which recounts in the browser (src/lib/cube.ts) so a click costs no request. A question, and each
// follow-up, is read by the API's model into a filter that only checks and unchecks boxes (src/lib/choices.ts). The rail takes
// the cells: one file, the same file from Python or R, or an assistant with the connector.

interface Example {
  q: string;
  where?: unknown;
  groups?: { name: string; gsms: string[] }[];
  equal?: boolean;
}

const EXAMPLES: Example[] = [
  { q: "macrophages in idiopathic pulmonary fibrosis" },
  { q: "blood from donors over 80" },
  { q: "breast tissue from women of African ancestry" },
  { q: "fetal brain cells from the second trimester" },
  {
    q: "week-21 cortical organoids, PTEN knockout vs wild type",
    where: { field: "sample", any: ["GSM6605592", "GSM6605595", "GSM6605590", "GSM6605593"] },
    groups: [
      { name: "PTEN knockout", gsms: ["GSM6605592", "GSM6605595"] },
      { name: "wild type", gsms: ["GSM6605590", "GSM6605593"] },
    ],
  },
  {
    q: "A375 melanoma before and after dabrafenib + trametinib, equal numbers",
    where: { field: "sample", any: ["GSM5857969", "GSM5857968"] },
    groups: [
      { name: "dabrafenib + trametinib", gsms: ["GSM5857969"] },
      { name: "before treatment", gsms: ["GSM5857968"] },
    ],
    equal: true,
  },
];

const ASSISTANTS = [
  { key: "files", label: "Files" },
  { key: "claude", label: "Claude", logo: "claude" as const },
  { key: "chatgpt", label: "ChatGPT", logo: "openai" as const },
  { key: "gemini", label: "Gemini", logo: "googlegemini" as const },
  { key: "cursor", label: "Cursor", logo: "cursor" as const },
];

const READ_LINES = {
  python: { install: "pip install -U singlet", read: (f: string) => `adata = singlet.read_cells("${f}")`, note: "AnnData, with every cell's labels and sample facts in .obs" },
  r: { install: 'remotes::install_github("Singlet-Bio/singlet", subdir = "r")', read: (f: string) => `sce <- singlet::read_cells("${f}")`, note: 'SingleCellExperiment; as = "seurat" for Seurat' },
};

/** Above this many samples the UMI and gene histograms are not drawn (the cell index would scan too much for a click). */
const MAX_SCAN_SAMPLES = 1500;
/** The longest question the API reads; a long conversation keeps its latest turns. */
const MAX_Q = 500;
/** Past this many bytes the browser keeps the files apart rather than join them in memory. */
const MAX_JOIN_BYTES = 1.5e9;

const snapshot = SNAPSHOT as unknown as Snapshot;

type DlState =
  | { kind: "idle" }
  | { kind: "getting"; part: number; parts: number }
  | { kind: "downloading"; part: number; parts: number; bytes: number }
  | { kind: "joining"; share: number }
  | { kind: "done"; files: string[]; cells: number; apart?: boolean }
  | { kind: "error"; message: string };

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

const hasChoices = (c: Choices) => Object.values(c.out).some((s) => s.size) || c.studies.size > 0 || !!c.keep || !!c.age || !!c.noAge || c.low || !!c.umi || !!c.genes;

/** The conversation as one question for the API: every turn, the oldest dropped first when it runs long. */
function joinTurns(turns: string[]): string {
  let t = [...turns];
  const join = (xs: string[]) => xs.join("; then: ");
  while (t.length > 1 && join(t).length > MAX_Q) t = t.slice(1);
  return join(t).slice(0, MAX_Q);
}

const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** What a question did, in a sentence: the boxes it checked and what they come to. */
function replyFor(cube: Cube, c: Choices, rc: Recount, unplaced: string[]): string {
  const words = describeChoices(cube, c, 3, rc);
  const head = words.length ? `Checked ${words.join("; ")}.` : "Nothing in that matched a box, so every box is still checked.";
  const tail = rc.cells ? ` That is ${fmt(rc.cells)} cells in ${plural(rc.samples, "sample", "samples")} from ${plural(rc.studies, "study", "studies")}.` : " No cells match all of that together.";
  const skip = unplaced.length ? ` Not matched to a box: ${unplaced.join("; ")}.` : "";
  return head + tail + skip;
}

export default function Find() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, openSignIn } = useAuth();
  const turns = useMemo(() => params.getAll("q").map((s) => s.trim()).filter(Boolean), [params]);
  const q = turns.length ? joinTurns(turns) : "";
  const example = turns.length === 1 ? EXAMPLES.find((e) => e.q === turns[0]) : undefined;
  const [text, setText] = useState("");
  const [gate, setGate] = useState<null | "search" | "download">(null);
  useEffect(() => setText(""), [q]);
  usePageMeta({ path: q ? `/search?${params}` : "/", title: turns.length ? `${turns[turns.length - 1]} · singlet.bio` : undefined });

  // one suggestion, picked once per browser session
  const [tryIdx, setTryIdx] = useState<number | null>(null);
  useEffect(() => {
    let i = Number(sessionStorage.getItem("fx-try") ?? NaN);
    if (!Number.isInteger(i) || i < 0 || i >= EXAMPLES.length) {
      i = Math.floor(Math.random() * EXAMPLES.length);
      sessionStorage.setItem("fx-try", String(i));
    }
    setTryIdx(i);
  }, []);

  const [loaded, setLoaded] = useState(0);
  const atlasQ = useQuery({ queryKey: ["atlas"], queryFn: ({ signal }) => loadAtlas(signal, setLoaded), staleTime: Infinity, gcTime: Infinity, retry: 1 });
  const cube = useMemo(() => (atlasQ.data ? new Cube(atlasQ.data.atlas as unknown as CubeWire) : null), [atlasQ.data]);
  const readQ = useQuery({
    queryKey: ["read", q],
    queryFn: ({ signal }) => ask({ q, ai: true, cube: false }, signal),
    enabled: !!q && !example?.where,
    staleTime: 300_000,
    retry: false,
  });

  const [choices, setChoices] = useState<Choices>(noChoices);
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [placedQ, setPlacedQ] = useState<string | null>(null);
  // a question's filter becomes choices once both the atlas and the reading are here (once per question)
  const applied = useRef<string | null>(null);
  useEffect(() => {
    if (!cube || !q || applied.current === q) return;
    let where: unknown;
    let filters: Parameters<typeof whereToChoices>[1] = [];
    if (example?.where) where = example.where;
    else if (readQ.data) {
      where = readQ.data.answer.query.where;
      filters = readQ.data.answer.filters;
    } else return;
    applied.current = q;
    const r = whereToChoices(where, filters, cube);
    setChoices(r.choices);
    setOpened(partialCalls(cube, r.choices));
    setPlacedQ(q);
    setReplies((m) => ({ ...m, [q]: replyFor(cube, r.choices, cube.recount(r.choices), r.unplaced) }));
  }, [cube, q, readQ.data, example]);

  const [qcTick, setQcTick] = useState(0);
  // qcTick: the per-cell range shares inside the cube changed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rc = useMemo<Recount | null>(() => (cube ? cube.recount(choices) : null), [cube, choices, qcTick]);
  // until the atlas is here, the page is drawn from the counts made at build time
  const snap = useMemo(() => snapshotView(snapshot), []);
  const view = rc ?? snap.rc;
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

  /** Ask, or follow up: a follow-up is read together with what came before it, and replaces the boxes it checked. */
  const submit = useCallback(
    (raw?: string, fresh?: boolean) => {
      const t = (raw ?? text).trim();
      if (!t) return;
      const known = EXAMPLES.some((e) => e.q === t);
      if (!user && !known && aiSearches.count() >= FREE_AI_SEARCHES) {
        setGate("search");
        return;
      }
      if (!user && !known) aiSearches.bump();
      applied.current = null;
      const next = new URLSearchParams();
      for (const x of fresh || known ? [t] : [...turns, t]) next.append("q", x);
      navigate(`/search?${next}`);
    },
    [text, user, navigate, turns]
  );
  const startOver = () => {
    applied.current = null;
    setChoices(noChoices());
    setPlacedQ(null);
    setOpened(new Set());
    setText("");
    if (q) navigate("/");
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
    setChoices((c) => ({ ...c, out: { ...c.out, [field]: on ? new Set<number>() : new Set([...(rc?.fields[field] ?? []).map((v) => v.key), NONE]) } }));
  const setCalls = (keys: number[], keep: boolean) =>
    setChoices((c) => {
      const out = new Set(c.out.cell_type ?? []);
      for (const k of keys) if (keep) out.delete(k);
      else out.add(k);
      return { ...c, out: { ...c.out, cell_type: out } };
    });
  const toggleStudy = (i: number) =>
    setChoices((c) => {
      const s = new Set(c.studies);
      if (s.has(i)) s.delete(i);
      else s.add(i);
      return { ...c, studies: s };
    });

  const total = view.cells;
  const panel = (key: string, children?: ReactNode) => {
    const f = FIELDS.find((x) => x.key === key)!;
    return (
      <Panel key={key} title={f.title} source={f.source} doc={f.doc} values={view.fields[key] ?? []} total={total} onToggle={(k) => toggle(key, k)} onAll={(on) => setAll(key, on)}>
        {children}
      </Panel>
    );
  };
  const reading = !!q && !example?.where && readQ.isFetching;
  const waiting = !!q && placedQ !== q && !readQ.error; // asked, and the boxes are not yet checked for it
  const err = readQ.error as FindError | null;
  const changed = hasChoices(choices);
  const hints = useMemo(() => (cube && rc && rc.cells === 0 ? relaxHints(cube, choices) : []), [cube, rc, choices]);
  const chat = useRef<HTMLDivElement>(null);
  useEffect(() => {
    chat.current?.scrollTo({ top: chat.current.scrollHeight });
  }, [turns.length, replies, waiting]);

  return (
    <div className="fx">
      <header>
        <div className="frame">
          <Link to="/" className="mark" aria-label="singlet.bio home" onClick={startOver}>
            <SiteLogo variant="lockup" theme="light" height={22} link={false} />
          </Link>
          <nav>
            <Link to="/docs">Docs</Link>
            <a href={GITHUB_REPO} target="_blank" rel="noreferrer">
              <Logo name="github" size={15} />
              GitHub
            </a>
            <AccountMenu />
          </nav>
        </div>
      </header>
      <main>
        <div className="frame">
          <div className="sheet">
            <div className="top">
              {turns.length > 0 && (
                <div className="chat fx-scroll" ref={chat} aria-live="polite">
                  {turns.map((t, i) => {
                    const key = joinTurns(turns.slice(0, i + 1));
                    const last = i === turns.length - 1;
                    return (
                      <div className="turn" key={i}>
                        <p className="you">{t}</p>
                        {last && err ? (
                          <p className="bot err">That did not read: {err.message}</p>
                        ) : last && waiting ? (
                          <p className="bot wait">
                            <SearchMark size={13} busy />
                            {reading ? "Reading your question…" : "Checking the boxes…"}
                          </p>
                        ) : replies[key] ? (
                          <p className="bot">
                            <SearchMark size={13} />
                            {replies[key]}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
              <Prompt value={text} onChange={setText} onSubmit={() => submit()} busy={reading} placeholder={turns.length ? "Follow up: narrow it, widen it, or change it" : "Describe the cells you need"} />
              <div className="said">
                {turns.length ? (
                  <a className="u" role="button" onClick={startOver}>
                    Start over
                  </a>
                ) : (
                  <span className="try" style={{ visibility: tryIdx === null ? "hidden" : undefined }}>
                    Try{" "}
                    <a className="u" href={`/search?${new URLSearchParams({ q: EXAMPLES[tryIdx ?? 0].q })}`} onClick={(ev) => (ev.preventDefault(), submit(EXAMPLES[tryIdx ?? 0].q, true))}>
                      {EXAMPLES[tryIdx ?? 0].q}
                    </a>
                  </span>
                )}
              </div>
              <div className="headline">
                <Num className="n" value={view.cells} />
                <span className="of">
                  cells · {fmt(view.samples)} samples · {plural(view.studies, "study", "studies")}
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
                ) : (
                  changed && (
                    <a className="u reset" role="button" onClick={startOver}>
                      Check every box
                    </a>
                  )
                )}
              </div>
              {hints.length > 0 && (
                <div className="relax">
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
                </div>
              )}
              <p className="hint">The box by a field's name checks or unchecks all of it. Green counts are the cells in your selection; gray counts are what a value would add back.</p>
              <div className={`panels${rc && cube ? "" : " wait"}`} aria-busy={!rc}>
                <div className="col">
                  <TreePanel cube={cube ?? snap.tree} rc={view} total={total} onSet={setCalls} opened={opened} setOpened={setOpened} />
                  {panel("organism")}
                  {panel("tissue_type")}
                  {panel("sample_kind")}
                  {panel("cell_line")}
                </div>
                <div className="col">
                  {panel("tissue")}
                  {panel("disease")}
                  {panel("donor_status")}
                  {panel("tumor_sample_type")}
                  {panel("perturbation")}
                  {panel("sorted")}
                </div>
                <div className="col">
                  {panel("sex")}
                  {panel("ancestry")}
                  <AgePanel rc={view} choices={choices} setChoices={setChoices} total={total} />
                  {panel("development_stage")}
                  {panel("assay")}
                  {panel("chemistry")}
                </div>
              </div>
            </div>
            {cube && rc ? (
              <Rail cube={cube} rc={rc} choices={choices} setChoices={setChoices} sample={sample} sampleLoading={!!scan && sampleQ.isLoading} scanOk={!!scanKey} example={example} signedIn={!!user} onGate={() => setGate("download")} />
            ) : (
              <RailWaiting />
            )}
            <div className="low">
              <Studies rows={view.studyRows} total={rc ? view.studyRows.length : snapshot.nStudyRows} rc={view} onToggle={rc ? toggleStudy : undefined} />
            </div>
          </div>
        </div>
      </main>
      <footer className="foot">
        <div className="frame">
          <span className="r">
            <Link to="/data-license" className="u">
              Data CC0
            </Link>
            {" · "}
            <a href={`${GITHUB_REPO}/blob/main/LICENSE`} target="_blank" rel="noreferrer" className="u">
              Code MIT
            </a>
            {" · "}
            <span>singlet.bio is developed and maintained by the DeBruine Lab, Grand Valley State University · </span>
            <Link to="/docs#citation" className="u">
              Cite
            </Link>
            {" · "}
            <a href={GITHUB_REPO} target="_blank" rel="noreferrer" className="u">
              GitHub
            </a>
          </span>
        </div>
      </footer>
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
                <p>An account is free, and lets you download every matching cell rather than up to {fmt(SIGNED_OUT_CELLS)}.</p>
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
  );
}

/** The rail while the atlas loads: what it will offer, nothing to click yet. */
function RailWaiting() {
  return (
    <aside className="rail" aria-busy="true">
      <h2>Get these cells</h2>
      <div className="tabs">
        {ASSISTANTS.map((a) => (
          <a key={a.key} className={a.key === "files" ? "on" : ""}>
            {a.logo ? (
              <Logo name={a.logo} size={18} />
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path d="M9 2.5v9M5 8l4 4 4-4M3 15h12" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {a.label}
          </a>
        ))}
      </div>
      <div className="step" style={{ borderTop: 0, paddingTop: 0, marginTop: 14 }}>
        <div className="sh">
          <span>Cells</span>
          <b>10,000</b>
        </div>
        <div className="shim" style={{ height: 2, margin: "12px 0 10px" }} />
      </div>
      <div className="dock">
        <button type="button" className="go" disabled>
          <SearchMark size={14} busy light />
          Loading the atlas
        </button>
      </div>
    </aside>
  );
}

function AgePanel({ rc, choices, setChoices, total }: { rc: Recount; choices: Choices; setChoices: (f: (c: Choices) => Choices) => void; total: number }) {
  const inRange = choices.age ? rc.age.lo.reduce((a, y, i) => a + (y >= choices.age![0] - 1e-6 && y <= choices.age![1] ? rc.age.cells[i] : 0), 0) : 0;
  return (
    <div className="p">
      <h3>
        <span>
          Age
          <Q to="/docs/labels#age" />
        </span>
        <i>from GEO</i>
      </h3>
      <p className="sub">
        {choices.age ? (
          <>
            <b>{ageText(choices.age)}</b> · {fmtK(inRange)} cells
          </>
        ) : (
          <>conception to old age · known for {fmtK(rc.age.known)} cells</>
        )}
      </p>
      {rc.age.known > 0 && (
        <RangeHist
          edges={[...AGE_BINS.map((b) => b.lo), AGE_TOP]}
          labels={AGE_BINS.map((b) => b.label)}
          cells={rc.age.cells}
          range={choices.age}
          onRange={(r) => setChoices((c) => ({ ...c, age: r }))}
        />
      )}
      <div className="bars" style={{ marginTop: 6 }}>
        <Row label="age not recorded" cells={rc.age.unknown} total={total} state={choices.noAge ? "off" : "on"} onToggle={() => setChoices((c) => ({ ...c, noAge: !c.noAge }))} />
      </div>
    </div>
  );
}

// ── studies ──────────────────────────────────────────────────────────────────

const PAGE_SIZES = [25, 50, 100];

function Studies({ rows: all, total, rc, onToggle }: { rows: StudyRow[]; total: number; rc: Recount; onToggle?: (i: number) => void }) {
  const rows = useMemo(() => all.filter((r) => r.cells > 0 || r.out).sort(checkedFirst), [all]);
  const kept = rows.filter((r) => !r.out).length;
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * size, (at + 1) * size);
  useEffect(() => setPage(0), [size, rows.length]);
  return (
    <div className="tb studies">
      <h3>
        <span>
          Studies
          <Q to="/docs/processing#made" />
        </span>
        <i>{onToggle ? "uncheck a study to leave it out" : "the largest, until the atlas loads"}</i>
      </h3>
      <table>
        <thead>
          <tr>
            <th className="sck" />
            <th className="acc">Study</th>
            <th className="ti" />
            <th className="k num">Samples</th>
            <th className="c num">Cells</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.gse} className={r.out ? "off" : ""} onClick={onToggle ? () => onToggle(r.i) : undefined} role="checkbox" aria-checked={!r.out}>
              <td className="sck">
                <Check state={r.out ? "off" : "on"} />
              </td>
              <td className="acc">
                <a href={`/study/${r.gse}`} onClick={(e) => e.stopPropagation()} className="u">
                  {r.gse}
                </a>
                {r.year && <span>{r.year}</span>}
              </td>
              <td className="ti">
                {r.title ?? ""}
                {r.pmid && (
                  <a className="pm" href={`https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`} target="_blank" rel="noreferrer" title={`PubMed ${r.pmid}`} aria-label={`The paper on PubMed (${r.pmid})`} onClick={(e) => e.stopPropagation()}>
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
                    </svg>
                  </a>
                )}
              </td>
              <td className="k num" title={fmt(r.samples)}>
                {fmtK(r.samples)}
              </td>
              <td className="c num">
                <Num value={r.cells} short />
              </td>
            </tr>
          ))}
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

/** What each file of the download asks the export for: the body the page itself sends, without the layer. */
function fileBodies(plan: Part[]): Record<string, unknown>[] {
  return plan.map((p) => ({
    where: p.where ?? null,
    max_cells: p.maxCells,
    ...(p.groups ? { groups: p.groups.map((g) => ({ name: g.name, where: g.where })) } : {}),
    ...(p.low ? { include_low_qc: true } : {}),
  }));
}

/** A script that asks the export for exactly these files with an API key, then reads them. */
function codeFor(lang: "python" | "r", bodies: Record<string, unknown>[], layers: string[], origin: string): string {
  const json = JSON.stringify(bodies);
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
      "for i, body in enumerate(FILES, 1):",
      "    for layer in LAYERS:",
      "        r = requests.post(",
      `            "${origin}/api/cells/export",`,
      '            json={**body, "modality": layer, "format": "mtx"},',
      '            headers={"Authorization": f"Bearer {KEY}"},',
      "        )",
      "        r.raise_for_status()",
      '        with open(f"singlet_cells/part{i:02d}_{layer}.zip", "wb") as f:',
      "            f.write(r.content)",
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
    `  httr2::request("${origin}/api/cells/export") |>`,
    "    httr2::req_auth_bearer_token(key) |>",
    '    httr2::req_body_json(c(files[[i]], list(modality = layer, format = "mtx")), auto_unbox = TRUE, null = "null") |>',
    '    httr2::req_perform(path = sprintf("singlet_cells/part%02d_%s.zip", i, layer))',
    "}",
    "",
    'sce <- singlet::read_cells("singlet_cells")',
  ].join("\n");
}

// ── the rail: get these cells ────────────────────────────────────────────────

const STEPS = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000];

function Rail({ cube, rc, choices, setChoices, sample, sampleLoading, scanOk, example, signedIn, onGate }: { cube: Cube; rc: Recount; choices: Choices; setChoices: (f: (c: Choices) => Choices) => void; sample: CellSample | null; sampleLoading: boolean; scanOk: boolean; example?: Example; signedIn: boolean; onGate: () => void }) {
  const [tab, setTab] = useState("files");
  const [lang, setLang] = useState<"python" | "r">("python");
  const [layers, setLayers] = useState<Set<string>>(new Set(["counts"]));
  const [want, setWant] = useState(10000);
  const [dl, setDl] = useState<DlState>({ kind: "idle" });
  const [fileName, setFileName] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const cap = signedIn ? rc.cells : Math.min(rc.cells, SIGNED_OUT_CELLS);
  const steps = [...STEPS.filter((s) => s < cap), cap];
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

  const where = useMemo(() => choicesWhere(cube, choices), [cube, choices]);
  const low = choices.low;
  const groups = example?.groups && choices.keep ? example.groups : undefined;
  const gIdx = useMemo(() => new Map(cube.w.samples.gsm.map((g, i) => [g, i])), [cube]);
  const cellsOf = useCallback((gsm: string) => rc.perSample[gIdx.get(gsm) ?? -1] ?? 0, [rc, gIdx]);
  const per = groups ? groups.map((g) => g.gsms.reduce((k, gsm) => k + cellsOf(gsm), 0)) : [];
  const each = groups && example?.equal ? Math.floor(Math.min(target / groups.length, ...per.filter((x) => x > 0))) : 0;
  const perGroup = groups ? each || Math.max(1, Math.round((target * Math.max(...per)) / (per.reduce((a, b) => a + b, 0) || 1))) : 0;
  // the files of the download, planned before the click so the button says what they will hold
  const plan = useMemo(() => {
    let parts: Part[];
    if (!rc.cells) parts = [];
    else if (groups && target <= 10000) {
      // one file, a share for each group (split into a file per group if it is too much to read at once)
      parts = [{ where, maxCells: perGroup, low, groups: groups.map((g) => ({ name: g.name, where: scoped(where, g.gsms), gsms: g.gsms })) }];
    } else if (target <= 10000) parts = [{ where, maxCells: target, low, base: where, samples: planParts(cube, rc, target, Infinity, Infinity)[0]?.samples }];
    else parts = planParts(cube, rc, target).map((p) => ({ where: scoped(where, p.gsms), maxCells: p.cells, low, base: where, samples: p.samples }));
    // files the export would refuse for holding too many values (dense cells), split before asking
    const genesOf = (gsm: string) => Number(cube.w.samples.genes?.[gIdx.get(gsm) ?? -1]) || 2000;
    return fitParts(parts, genesOf, cellsOf, !!example?.equal);
  }, [where, low, cube, rc, groups, target, perGroup, example, gIdx, cellsOf]);
  // the export spreads each file over at most 10 studies: how many studies the cells will come from
  const spread = useMemo(() => {
    let n = 0;
    for (const p of plan) {
      const st = new Set((p.samples ?? p.groups?.flatMap((g) => (g.gsms ?? []).map((gsm) => ({ gsm }))) ?? []).map((x) => cube.w.samples.study[gIdx.get(x.gsm) ?? -1]));
      n += Math.min(10, st.size || rc.studies);
    }
    return Math.min(n, rc.studies);
  }, [plan, cube, gIdx, rc.studies]);
  const shown = groups && target <= 10000 ? plan.reduce((a, p) => a + (p.groups ?? []).reduce((k, g) => k + Math.min(p.maxCells, (g.gsms ?? []).reduce((n, x) => n + cellsOf(x), 0)), 0), 0) : target;
  const download = async () => {
    if (!signedIn && downloads.count() >= FREE_DOWNLOADS) {
      onGate();
      return;
    }
    const jobs = [...layers].flatMap((layer) => plan.map((p) => ({ layer, p })));
    const ctl = new AbortController();
    abort.current = ctl;
    const files: string[] = [];
    const got_: { blob: Blob; name: string; layer: string }[] = [];
    let cells = 0;
    let splits = 0;
    try {
      // two files at a time: most of a file's time is the data Worker reading and decoding its cells, not the transfer
      const queue = [...jobs];
      const bytes = new Map<number, number>();
      let seq = 0;
      const show = () => {
        const total = files.length + queue.length + bytes.size;
        const moving = [...bytes.values()].reduce((a, b) => a + b, 0);
        setDl(moving > 0 ? { kind: "downloading", part: files.length + 1, parts: total, bytes: moving } : { kind: "getting", part: files.length + 1, parts: total });
      };
      const worker = async () => {
        for (;;) {
          const job = queue.shift();
          if (!job) {
            // a file still being fetched may yet be split into more
            if (!bytes.size) return;
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          const id = seq++;
          bytes.set(id, 0);
          show();
          let got: { blob: Blob; name: string; cells: number };
          try {
            got = await downloadPart(job.p, job.layer, (n) => (bytes.set(id, n), show()), ctl.signal);
          } catch (e) {
            bytes.delete(id);
            // too much to read in one file (cells scattered through large samples): the same samples in smaller files
            const ratio = overBudget(e);
            const smaller = ratio ? splitPart(job.p, ratio) : [];
            if (!smaller.length || splits++ > 24) throw e;
            const layer = job.layer;
            queue.unshift(...smaller.map((p) => ({ layer, p })));
            continue;
          }
          bytes.delete(id);
          got_.push({ blob: got.blob, name: got.name, layer: job.layer });
          files.push(got.name);
          cells += job.layer === [...layers][0] ? got.cells : 0;
          show();
        }
      };
      setDl({ kind: "getting", part: 1, parts: jobs.length });
      await Promise.all([worker(), worker()]).catch((e) => {
        ctl.abort();
        throw e;
      });
      // one file: the parts joined in the browser (each layer, and each species, its own folder inside)
      const name = got_[0].name.replace(/_part\d+(?=\.zip$)/, "");
      const size = got_.reduce((a, g) => a + g.blob.size, 0);
      let apart = false;
      if (got_.length === 1) saveBlob(got_[0].blob, name);
      else if (size > MAX_JOIN_BYTES) {
        // too much to join in browser memory: the parts as they came, which read_cells reads as one
        apart = true;
        got_.forEach((g, i) => saveBlob(g.blob, name.replace(/\.zip$/, `_${g.layer}_part${String(i + 1).padStart(2, "0")}.zip`)));
      } else {
        setDl({ kind: "joining", share: 0 });
        const one = await mergeInWorker(
          got_.map((g) => ({ blob: g.blob, layer: g.layer })),
          name,
          (share) => setDl({ kind: "joining", share })
        );
        saveBlob(one, name);
      }
      downloads.bump();
      setFileName(apart ? name.replace(/\.zip$/, "_*.zip") : name);
      setDl({ kind: "done", files: apart ? files : [name], cells, apart });
    } catch (e) {
      if ((e as Error).name === "AbortError") setDl({ kind: "idle" });
      else setDl({ kind: "error", message: (e as Error).message });
    }
  };

  const words = describeChoices(cube, choices);
  const prompt = [
    `With the singlet connector, find the cells of the singlet.bio atlas that match this search_cells filter${low ? " (with include_low_qc)" : ""}:`,
    "",
    where ? JSON.stringify(where) : "(no filter: every cell)",
    "",
    `${words.length ? `In words: ${words.join("; ")}. ` : ""}It should come to ${fmt(rc.cells)} cells in ${fmt(rc.samples)} samples from ${fmt(rc.studies)} ${rc.studies === 1 ? "study" : "studies"}.${groups ? ` Keep the groups apart: ${groups.map((g) => `${g.name} (${g.gsms.join(", ")})`).join(" vs ")}${example?.equal ? ", with equal numbers of cells" : ""}.` : ""}`,
    "",
    `Get ${fmt(shown)} of these cells with export_cells and save them to an AnnData file (.h5ad). Then give me a summary in the chat: the number of cells, samples and studies; the composition by cell type, tissue, disease, sex and ancestry; and key QC metrics (median UMIs and genes per cell, and mitochondrial fraction).`,
  ].join("\n");
  const file = fileName ?? "singlet_cells_….zip";
  const lines = READ_LINES[lang];
  const origin = typeof window === "undefined" || /localhost|127\.0\.0\.1/.test(window.location.origin) ? "https://singlet.bio" : window.location.origin;
  const code = codeFor(lang, fileBodies(plan), [...layers], origin);

  return (
    <aside className="rail">
      <h2>Get these cells</h2>
      <div className="tabs" role="tablist">
        {ASSISTANTS.map((a) => (
          <a key={a.key} role="tab" aria-selected={tab === a.key} className={tab === a.key ? "on" : ""} onClick={() => setTab(a.key)}>
            {a.logo ? (
              <Logo name={a.logo} size={18} />
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path d="M9 2.5v9M5 8l4 4 4-4M3 15h12" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {a.label}
          </a>
        ))}
      </div>
      {tab !== "files" ? (
        <div className="how">
          <div className="hd">
            <b>1. Add the connector</b>
            <Copy text={MCP_URL} />
          </div>
          <div className="box mono">{MCP_URL}</div>
          <p className="tip">
            {tab === "claude" && "Claude: Settings → Connectors → Add custom connector. Sign in with Google or GitHub when asked."}
            {tab === "chatgpt" && "ChatGPT: Settings → Connectors → Create (developer mode). Sign in with Google or GitHub when asked."}
            {tab === "gemini" && "Gemini CLI: add the URL under mcpServers in settings.json, then sign in when asked."}
            {tab === "cursor" && "Cursor: Settings → MCP → Add new server with this URL, then sign in when asked."}{" "}
            <Link to="/docs/mcp#setup" className="u">
              Steps
            </Link>
          </p>
          <div className="hd" style={{ marginTop: 12 }}>
            <b>2. Ask for the same cells</b>
            <Copy text={prompt} />
          </div>
          <div className="box pre fx-scroll">{prompt}</div>
        </div>
      ) : (
        <>
          <div className="step" style={{ borderTop: 0, paddingTop: 0, marginTop: 14 }}>
            <div className="sh">
              <span>
                Cells{" "}
                <i hidden={!rc.cells}>
                  · from {spread < rc.studies ? "about " : ""}
                  {fmt(spread)} of {fmt(rc.studies)} {rc.studies === 1 ? "study" : "studies"}
                </i>
              </span>
              <b>
                <Num value={target} />
              </b>
            </div>
            <input type="range" className="one" min={0} max={steps.length - 1} value={pos} aria-label="Cells to download" style={{ ["--p" as string]: `${steps.length > 1 ? (100 * pos) / (steps.length - 1) : 100}%` }} onChange={(e) => setWant(steps[Number(e.target.value)])} />
            <div className="ticks">
              <span>{fmt(steps[0])}</span>
              <span>{fmt(cap)}</span>
            </div>
            {!signedIn && rc.cells > SIGNED_OUT_CELLS && (
              <div className="cap">
                <a className="u" role="button" onClick={onGate}>
                  Sign in
                </a>{" "}
                for all {fmt(rc.cells)}
              </div>
            )}
            {groups && (
              <div className="cap" style={{ textAlign: "left" }}>
                Groups: {groups.map((g) => g.name).join(" vs ")}
                {example?.equal ? ", equal numbers" : ""}
              </div>
            )}
          </div>
          <div className="step">
            <div className="sh">
              <span>
                Layers
                <Q to="/docs/processing#layers" />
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
                <Q to="/docs/processing#qc" />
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
            <label className="opt" style={{ marginTop: 6 }}>
              <input type="checkbox" className="ck" checked={low} onChange={() => setChoices((c) => ({ ...c, low: !c.low }))} />
              <span className="nm">Include low-QC samples</span>
              <span />
            </label>
          </div>
          <div className="dock">
            <button type="button" className={`go${dl.kind === "done" ? " done" : ""}`} disabled={dl.kind === "getting" || dl.kind === "downloading" || dl.kind === "joining" || rc.cells === 0} onClick={download}>
              {dl.kind === "idle" && (rc.cells ? <>Download {fmt(shown)} cells</> : <>No cells to download</>)}
              {dl.kind === "error" && <>Try again</>}
              {dl.kind === "getting" && (
                <>
    <SearchMark size={14} busy light />
                  Getting cells{dl.parts > 1 ? ` · file ${dl.part} of ${dl.parts}` : ""}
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
            <div className="fine2">
              <span>
                {layers.size} {layers.size === 1 ? "layer" : "layers"} · per-cell labels and sample facts
              </span>
              <span>{signedIn ? "CC0" : "no account · CC0"}</span>
            </div>
          </div>
          <div className={`open${dl.kind === "done" ? " now" : ""}`}>
            <div className="sh">
              <span>
                Open it
                <Q to="/docs#cells" />
              </span>
              <span id="lang">
                <a className={lang === "python" ? "on" : ""} onClick={() => setLang("python")}>
                  <Logo name="python" size={13} /> Python
                </a>
                <a className={lang === "r" ? "on" : ""} onClick={() => setLang("r")}>
                  <Logo name="r" size={13} /> R
                </a>
              </span>
            </div>
            <div className="ln">
              <code>{lines.install}</code>
              <Copy text={lines.install} />
            </div>
            <div className="ln">
              <code>{lines.read(file)}</code>
              <Copy text={lines.read(file)} />
            </div>
            <p className="same">{lines.note}.</p>
          </div>
          <div className="open code">
            <div className="sh">
              <span>
                Or get the same cells from {lang === "python" ? "Python" : "R"}
                <Q to="/docs#api-keys" />
              </span>
              <Copy text={code} />
            </div>
            <p className="same">
              The same request as the button, so the same cells every time. It needs an API key in <code>SINGLET_API_KEY</code>:{" "}
              {signedIn ? (
                <Link to="/account" className="u">
                  make one on your account page
                </Link>
              ) : (
                <a className="u" role="button" onClick={onGate}>
                  sign in to make one
                </a>
              )}
              .
            </p>
            <pre className="snippet fx-scroll">{code}</pre>
          </div>
        </>
      )}
    </aside>
  );
}

const compact = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));
