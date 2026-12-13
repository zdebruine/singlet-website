import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { useAuth } from "@/components/auth/AuthProvider";
import { Check, checkedFirst, Copy, fmt, Logo, Mark, Num, Panel, Prompt, Q, RangeHist, Row, TreePanel } from "@/components/find/parts";
import { usePageMeta } from "@/hooks/usePageMeta";
import { loadAtlas } from "@/lib/atlas";
import { choicesWhere, describeChoices, scoped, whereToChoices } from "@/lib/choices";
import { cellHist, Cube, estimateQc, exactQc, FIELDS, logBins, NONE, noChoices, planParts, type CellSample, type Choices, type CubeWire, type Recount } from "@/lib/cube";
import { aiSearches, ask, cellSample, downloadPart, downloads, FILE_LAYERS, FindError, fitParts, FREE_AI_SEARCHES, FREE_DOWNLOADS, LAYERS, overBudget, rangeCount, saveBlob, SIGNED_OUT_CELLS, splitPart, type Part } from "@/lib/find-api";
import { GITHUB_REPO } from "@/lib/install-snippets";
import { MCP_URL } from "@/lib/mcp-snippets";
import "@/styles/finder.css";

// The search page is the product. It opens on every cell of the atlas (src/lib/atlas.ts) with every value of every field a checkbox,
// and recounts in the browser (src/lib/cube.ts), so a click costs no request. A question is read by the API's model into a filter
// that only checks and unchecks boxes (src/lib/choices.ts). The rail takes the cells: files, the same files from Python or R, or an
// assistant with the connector.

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

type DlState = { kind: "idle" } | { kind: "getting"; part: number; parts: number } | { kind: "downloading"; part: number; parts: number; bytes: number } | { kind: "done"; files: string[]; cells: number } | { kind: "error"; message: string };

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

export default function Find() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, openSignIn } = useAuth();
  const q = params.get("q") ?? "";
  const example = EXAMPLES.find((e) => e.q === q);
  const [text, setText] = useState(q);
  const [gate, setGate] = useState<null | "search" | "download">(null);
  useEffect(() => setText(q), [q]);
  usePageMeta({ path: q ? `/search?q=${encodeURIComponent(q)}` : "/", title: q ? `${q} · singlet.bio` : undefined });

  const atlasQ = useQuery({ queryKey: ["atlas"], queryFn: ({ signal }) => loadAtlas(signal), staleTime: Infinity, gcTime: Infinity, retry: 1 });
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
  const [unplaced, setUnplaced] = useState<string[]>([]);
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
    setUnplaced(r.unplaced);
    setOpened(partialCalls(cube, r.choices));
    setPlacedQ(q);
  }, [cube, q, readQ.data, example]);

  const [qcTick, setQcTick] = useState(0);
  // qcTick: the per-cell range shares inside the cube changed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rc = useMemo<Recount | null>(() => (cube ? cube.recount(choices) : null), [cube, choices, qcTick]);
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

  const submit = useCallback(
    (raw?: string) => {
      const t = (raw ?? text).trim();
      if (!t) return;
      const known = EXAMPLES.some((e) => e.q === t);
      if (!user && !known && aiSearches.count() >= FREE_AI_SEARCHES) {
        setGate("search");
        return;
      }
      if (!user && !known) aiSearches.bump();
      applied.current = null;
      navigate(`/search?${new URLSearchParams({ q: t })}`);
    },
    [text, user, navigate]
  );
  const startOver = () => {
    applied.current = null;
    setChoices(noChoices());
    setUnplaced([]);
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
  // only this value: every other value unchecked, "not recorded" too
  const only = (field: string, key: number) =>
    setChoices((c) => {
      const others = (rc?.fields[field] ?? []).map((v) => v.key).filter((k) => k !== key);
      return { ...c, out: { ...c.out, [field]: new Set([...others, NONE].filter((k) => k !== key)) } };
    });
  const setCalls = (keys: number[], keep: boolean) =>
    setChoices((c) => {
      const out = new Set(c.out.cell_type ?? []);
      for (const k of keys) if (keep) out.delete(k);
      else out.add(k);
      return { ...c, out: { ...c.out, cell_type: out } };
    });
  const onlyCall = (k: number) => {
    if (!cube) return;
    const keep = new Set(cube.subtree(k));
    setChoices((c) => ({ ...c, out: { ...c.out, cell_type: new Set(cube.w.cell_types.map((_, i) => i).filter((i) => !keep.has(i))) } }));
    setOpened((s) => new Set([...s, k]));
  };
  const toggleStudy = (i: number) =>
    setChoices((c) => {
      const s = new Set(c.studies);
      if (s.has(i)) s.delete(i);
      else s.add(i);
      return { ...c, studies: s };
    });

  const total = rc?.cells ?? 0;
  const panel = (key: string, children?: ReactNode) => {
    const f = FIELDS.find((x) => x.key === key)!;
    return (
      <Panel key={key} title={f.title} source={f.source} doc={f.doc} values={rc?.fields[key] ?? []} total={total} onToggle={(k) => toggle(key, k)} onOnly={(k) => only(key, k)}>
        {children}
      </Panel>
    );
  };
  const reading = !!q && !example?.where && readQ.isFetching;
  const err = readQ.error as FindError | null;
  const changed = hasChoices(choices);

  return (
    <div className="fx">
      <header>
        <div className="frame">
          <Link to="/" className="mark" aria-label="singlet.bio home" onClick={startOver}>
            <Mark />
            singlet.bio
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
              <Prompt value={text} onChange={setText} onSubmit={() => submit()} busy={reading} />
              <div className="said">
                {err ? (
                  <span className="err">
                    <b>That question did not read.</b> {err.message}
                  </span>
                ) : q && placedQ === q ? (
                  <span>
                    Boxes checked for your question.{unplaced.length > 0 && <> Not shown as boxes: {unplaced.join("; ")}.</>}{" "}
                    <a className="u" role="button" onClick={startOver}>
                      Start over
                    </a>
                  </span>
                ) : !q ? (
                  <span className="try">
                    Try{" "}
                    {EXAMPLES.map((e, i) => (
                      <span key={e.q}>
                        {i > 0 && " · "}
                        <a className="u" href={`/search?${new URLSearchParams({ q: e.q })}`} onClick={(ev) => (ev.preventDefault(), submit(e.q))}>
                          {e.q}
                        </a>
                      </span>
                    ))}
                  </span>
                ) : null}
              </div>
              <div className="headline">
                {rc ? (
                  <>
                    <Num className="n" value={rc.cells} />
                    <span className="of">
                      cells · {fmt(rc.samples)} samples · {fmt(rc.studies)} {rc.studies === 1 ? "study" : "studies"}
                      {cube?.qcBasis === "estimate" && " · about, until the cell index counts the ranges"}
                    </span>
                    {changed && !q && (
                      <a className="u reset" role="button" onClick={startOver}>
                        Check every box
                      </a>
                    )}
                  </>
                ) : atlasQ.error ? (
                  <span className="of">The atlas did not load. {(atlasQ.error as Error).message}</span>
                ) : (
                  <>
                    <span className="n shim" style={{ width: 220, height: 34 }} />
                    <span className="of">Loading every cell of the atlas…</span>
                  </>
                )}
              </div>
              <p className="hint">
                Describe the cells you need, or check and uncheck values yourself. <b>only</b> keeps one value. Each count is the cells in your selection; an unchecked value shows what it would add back.
              </p>
              {!rc || !cube ? (
                <Skeleton />
              ) : (
                <div className="panels">
                  <div className="col">
                    <TreePanel cube={cube} rc={rc} total={total} onSet={setCalls} onOnly={onlyCall} opened={opened} setOpened={setOpened} />
                    {panel("tissue")}
                    {panel("tissue_type")}
                    {panel("sample_kind")}
                    {panel("cell_line")}
                    {panel("sorted")}
                  </div>
                  <div className="col">
                    {panel("disease")}
                    {panel("donor_status")}
                    {panel("tumor_sample_type")}
                    {panel("perturbation")}
                    <AgePanel rc={rc} choices={choices} setChoices={setChoices} total={total} />
                    {panel("development_stage")}
                  </div>
                  <div className="col">
                    {panel("sex")}
                    {panel("ancestry")}
                    {panel("assay")}
                    {panel("chemistry")}
                    {panel("organism")}
                  </div>
                </div>
              )}
            </div>
            {cube && rc && (
              <>
                <Rail cube={cube} rc={rc} choices={choices} setChoices={setChoices} sample={sample} sampleLoading={!!scan && sampleQ.isLoading} scanOk={!!scanKey} example={example} signedIn={!!user} onGate={() => setGate("download")} />
                <div className="low">
                  <Studies rc={rc} onToggle={toggleStudy} />
                </div>
              </>
            )}
          </div>
        </div>
      </main>
      <footer className="foot">
        <div className="frame">
          <span className="r">
            <span>CC0 · DeBruine Lab, Grand Valley State University · </span>
            <Link to="/docs#cite" className="u">
              Cite
            </Link>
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

function Skeleton() {
  return (
    <div className="panels">
      {[0, 1, 2].map((c) => (
        <div className="col" key={c}>
          {[0, 1].map((p) => (
            <div key={p} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="shim" style={{ height: 14, width: 90, marginBottom: 6 }} />
              {[0, 1, 2, 3, 4].map((r) => (
                <div className="shim" key={r} style={{ height: 22, width: `${92 - r * 13}%` }} />
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function AgePanel({ rc, choices, setChoices, total }: { rc: Recount; choices: Choices; setChoices: (f: (c: Choices) => Choices) => void; total: number }) {
  return (
    <div className="p">
      <h3>
        <span>
          Age
          <Q to="/docs/labels#development-stage" />
        </span>
        <i>from GEO</i>
      </h3>
      <p className="sub">
        {choices.age ? (
          <>
            <b>
              {choices.age[0]}–{choices.age[1]} y
            </b>{" "}
            · {fmt(rc.age.lo.reduce((a, y, i) => a + (y >= choices.age![0] && y <= choices.age![1] ? rc.age.cells[i] : 0), 0))} cells in range
          </>
        ) : (
          <>exact age recorded for {fmt(rc.age.known)} cells</>
        )}
      </p>
      {rc.age.known > 0 && <RangeHist edges={[...rc.age.lo, rc.age.max + 1]} cells={rc.age.cells} range={choices.age} onRange={(r) => setChoices((c) => ({ ...c, age: r }))} unit="y" />}
      <div className="bars" style={{ marginTop: 6 }}>
        <Row label="no exact age" cells={rc.age.unknown} total={total} state={choices.noAge ? "off" : "on"} onToggle={() => setChoices((c) => ({ ...c, noAge: !c.noAge }))} />
      </div>
    </div>
  );
}

// ── studies ──────────────────────────────────────────────────────────────────

function Studies({ rc, onToggle }: { rc: Recount; onToggle: (i: number) => void }) {
  const rows = useMemo(() => rc.studyRows.filter((r) => r.cells > 0 || r.out).sort(checkedFirst), [rc.studyRows]);
  const kept = rows.filter((r) => !r.out);
  const [all, setAll] = useState(false);
  const SHOW = 25;
  const shownRows = all ? rows : rows.slice(0, SHOW);
  const hidden = rows.length - shownRows.length;
  return (
    <div className="tb studies">
      <h3>
        <span>
          Studies
          <Q to="/docs/processing#combining-studies" />
        </span>
        <i>uncheck a study to leave it out</i>
      </h3>
      <table>
        <thead>
          <tr>
            <th className="ck" />
            <th className="acc">Study</th>
            <th className="ti" />
            <th className="k num">Samples</th>
            <th className="c num">Cells</th>
          </tr>
        </thead>
        <tbody>
          {shownRows.map((r) => (
            <tr key={r.gse} className={r.out ? "off" : ""} onClick={() => onToggle(r.i)} role="checkbox" aria-checked={!r.out}>
              <td className="ck">
                <Check state={r.out ? "off" : "on"} />
              </td>
              <td className="acc">
                <a href={`/study/${r.gse}`} onClick={(e) => e.stopPropagation()} className="u">
                  {r.gse}
                </a>
                {r.year && <span>{r.year}</span>}
              </td>
              <td className="ti">
                <span className="tt">
                  {r.title ?? ""}
                  {r.pmid && (
                    <a className="pm" href={`https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`} target="_blank" rel="noreferrer" title={`PubMed ${r.pmid}`} aria-label={`The paper on PubMed (${r.pmid})`} onClick={(e) => e.stopPropagation()}>
                      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
                      </svg>
                    </a>
                  )}
                </span>
                {r.authors && <span className="au">{r.authors}</span>}
              </td>
              <td className="k num">{fmt(r.samples)}</td>
              <td className="c num">
                <Num value={r.cells} />
              </td>
            </tr>
          ))}
          {rows.length > SHOW && (
            <tr className="more">
              <td colSpan={5}>
                <button type="button" className="u" onClick={() => setAll((v) => !v)}>
                  {all ? `Show the first ${SHOW}` : `Show ${fmt(hidden)} more ${hidden === 1 ? "study" : "studies"}`}
                </button>
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td />
            <td className="acc" colSpan={2}>
              <b>{fmt(kept.length)}</b> of {fmt(rows.length)} {rows.length === 1 ? "study" : "studies"}
            </td>
            <td className="k num">
              <b>{fmt(rc.samples)}</b>
            </td>
            <td className="c num">
              <b>
                <Num value={rc.cells} />
              </b>
            </td>
          </tr>
        </tfoot>
      </table>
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
          const many = files.length + queue.length + bytes.size > 0 || jobs.length > 1;
          const fname = many ? got.name.replace(/\.zip$/, `_${job.layer}_part${String(files.length + 1).padStart(2, "0")}.zip`) : got.name;
          saveBlob(got.blob, fname);
          files.push(fname);
          cells += job.layer === [...layers][0] ? got.cells : 0;
          show();
        }
      };
      setDl({ kind: "getting", part: 1, parts: jobs.length });
      await Promise.all([worker(), worker()]).catch((e) => {
        ctl.abort();
        throw e;
      });
      downloads.bump();
      setFileName(files.length === 1 ? files[0] : files[0].replace(/_part\d+\.zip$/, "_part*.zip"));
      setDl({ kind: "done", files, cells });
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
            <Link to="/docs/mcp" className="u">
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
                Cells <i>· sampled across {fmt(rc.studies)} {rc.studies === 1 ? "study" : "studies"}</i>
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
            {plan.length > 1 && <div className="cap">{fmt(plan.length)} files of up to 10,000 cells</div>}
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
                Each layer is its own file. <span>More in each sample's file</span>
              </summary>
              Through Python and R (<code>singlet.load</code>): {FILE_LAYERS.join(", ")}.
            </details>
          </div>
          <div className="step">
            <div className="sh">
              <span>
                Quality
                <Q to="/docs/processing#quality" />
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
            <button type="button" className={`go${dl.kind === "done" ? " done" : ""}`} disabled={dl.kind === "getting" || dl.kind === "downloading" || rc.cells === 0} onClick={download}>
              {dl.kind === "idle" && <>Download {fmt(shown)} cells</>}
              {dl.kind === "error" && <>Try again</>}
              {dl.kind === "getting" && (
                <>
                  <span className="hg" aria-hidden="true">
                    ⏳
                  </span>
                  Getting cells{dl.parts > 1 ? ` · file ${dl.part} of ${dl.parts}` : ""}
                </>
              )}
              {dl.kind === "downloading" && (
                <>
                  Downloading{dl.parts > 1 ? ` ${dl.part} of ${dl.parts}` : ""} · {(dl.bytes / 1e6).toFixed(1)} MB
                  <span className="bar" style={{ width: `${(100 * (dl.part - 0.5)) / dl.parts}%` }} />
                </>
              )}
              {dl.kind === "done" && <>✓ Downloaded · {fmt(dl.cells)} cells{dl.files.length > 1 ? ` in ${dl.files.length} files` : ""}</>}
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
                <Q to="/docs/access#read-cells" />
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
            <p className="same">{lines.note}. Several files: pass the folder or a list.</p>
          </div>
          <div className="open code">
            <div className="sh">
              <span>
                Or get the same cells from {lang === "python" ? "Python" : "R"}
                <Q to="/docs/access#read-cells" />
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
