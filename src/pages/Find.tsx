import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { useAuth } from "@/components/auth/AuthProvider";
import { Copy, fmt, Logo, Mark, Num, Panel, Prompt, Row, Q, RangeHist } from "@/components/find/parts";
import { usePageMeta } from "@/hooks/usePageMeta";
import { apiClient } from "@/integrations/api/client";
import { cellHist, choicesWhere, Cube, estimateQc, exactQc, FIELDS, logBins, NONE, noChoices, planParts, type CellSample, type Choices, type CubeWire, type Recount } from "@/lib/cube";
import { aiSearches, ask, cellSample, downloadPart, downloads, FILE_LAYERS, FindError, fitParts, FREE_AI_SEARCHES, FREE_DOWNLOADS, LAYERS, overBudget, rangeCount, saveBlob, SIGNED_OUT_CELLS, splitPart, type FindAnswer, type Part } from "@/lib/find-api";
import { GITHUB_REPO } from "@/lib/install-snippets";
import { MCP_URL } from "@/lib/mcp-snippets";
import "@/styles/finder.css";

// The search page is the product: one prompt, and an answer that is a sheet of the visitor's own cells. Every value of every
// field is a row that can be left out or put back; the numbers are recounted in the browser from the answer's cube
// (src/lib/cube.ts), so a click costs no request. The rail takes the cells: files, or an assistant with the connector.

interface Example {
  q: string;
  why: string;
  cells: number;
  studies: number;
  where?: unknown;
  groups?: { name: string; gsms: string[] }[];
  equal?: boolean;
}

/** Real answers (cells and studies as of the 2026-12-12 index), chosen to span sizes and kinds of question. */
const EXAMPLES: Example[] = [
  { q: "breast tissue from women of African ancestry", why: "sex and ancestry called from reads", cells: 443614, studies: 7 },
  { q: "blood from donors over 80", why: "age range", cells: 139660, studies: 7 },
  { q: "macrophages in idiopathic pulmonary fibrosis", why: "cell type within a disease", cells: 134744, studies: 8 },
  {
    q: "week-21 cortical organoids, PTEN knockout vs wild type",
    why: "genotype groups · 14,709 vs 15,581",
    cells: 30290,
    studies: 1,
    where: { field: "sample", any: ["GSM6605592", "GSM6605595", "GSM6605590", "GSM6605593"] },
    groups: [
      { name: "PTEN knockout", gsms: ["GSM6605592", "GSM6605595"] },
      { name: "wild type", gsms: ["GSM6605590", "GSM6605593"] },
    ],
  },
  {
    q: "A375 melanoma before and after dabrafenib + trametinib, equal numbers",
    why: "treatment groups · equal numbers",
    cells: 15625,
    studies: 1,
    where: { field: "sample", any: ["GSM5857969", "GSM5857968"] },
    groups: [
      { name: "dabrafenib + trametinib", gsms: ["GSM5857969"] },
      { name: "before treatment", gsms: ["GSM5857968"] },
    ],
    equal: true,
  },
];

const AI_PREF = "singlet:ai-search:v1";
const readAi = () => {
  try {
    return window.localStorage.getItem(AI_PREF) !== "0";
  } catch {
    return true;
  }
};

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

type DlState = { kind: "idle" } | { kind: "getting"; part: number; parts: number } | { kind: "downloading"; part: number; parts: number; bytes: number } | { kind: "done"; files: string[]; cells: number } | { kind: "error"; message: string };

export default function Find() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, openSignIn } = useAuth();
  const q = params.get("q") ?? "";
  const whereParam = params.get("where");
  const example = EXAMPLES.find((e) => e.q === q && e.where);
  const where = useMemo(() => (example?.where ? example.where : whereParam ? safeJson(whereParam) : null), [example, whereParam]);
  const [text, setText] = useState(q);
  const [ai, setAiState] = useState(true);
  const [low, setLow] = useState(params.get("low") === "1");
  const [gate, setGate] = useState<null | "ai" | "download">(null);
  useEffect(() => setAiState(readAi()), []);
  useEffect(() => setText(q), [q]);
  usePageMeta({ path: q ? `/search?q=${encodeURIComponent(q)}` : "/", title: q ? `${q} · singlet.bio` : undefined });

  const setAi = (v: boolean) => {
    setAiState(v);
    try {
      window.localStorage.setItem(AI_PREF, v ? "1" : "0");
    } catch {
      /* no storage */
    }
  };

  const asking = !!(q || where);
  const { data: stats } = useQuery({ queryKey: ["corpus-stats"], queryFn: () => apiClient.stats(), staleTime: 120_000 });
  const answerQ = useQuery({
    queryKey: ["find", q, where ? JSON.stringify(where) : "", ai && !example, low],
    queryFn: ({ signal }) => ask({ q: example ? undefined : q || undefined, where: where ?? undefined, ai: ai && !example, includeLowQc: low }, signal),
    enabled: asking,
    staleTime: 300_000,
    retry: false,
  });
  const answer = answerQ.data?.answer;
  // an AI reading counts toward the signed-out allowance; a vocabulary reading does not
  const counted = useRef<string | null>(null);
  useEffect(() => {
    const src = answer?.question?.source;
    if (!user && answer && src && src !== "vocabulary" && counted.current !== q) {
      counted.current = q;
      aiSearches.bump();
    }
  }, [answer, user, q]);

  const submit = useCallback(
    (raw?: string) => {
      const t = (raw ?? text).trim();
      if (!t) return;
      if (ai && !user && aiSearches.count() >= FREE_AI_SEARCHES && !EXAMPLES.some((e) => e.q === t)) {
        setGate("ai");
        return;
      }
      const next = new URLSearchParams();
      next.set("q", t);
      navigate(`/search?${next}`);
    },
    [text, ai, user, navigate]
  );

  return (
    <div className="fx">
      <header>
        <div className="frame">
          <Link to="/" className="mark" aria-label="singlet.bio home">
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
        {!asking ? (
          <FirstVisit text={text} setText={setText} submit={submit} ai={ai} setAi={setAi} />
        ) : (
          <div className="frame">
            <Answer key={`${q}|${whereParam ?? ""}|${low}`} text={text} setText={setText} submit={submit} ai={ai} setAi={setAi} answerQ={answerQ} example={example} signedIn={!!user} low={low} setLow={(v) => {
              setLow(v);
              const next = new URLSearchParams(params);
              if (v) next.set("low", "1");
              else next.delete("low");
              setParams(next, { replace: true });
            }} onGate={() => setGate("download")} />
          </div>
        )}
      </main>
      <footer className="foot">
        <div className="frame">
          {stats && (
            <>
              <span>
                <b>{fmt(stats.cells_in_files ?? stats.total_cells)}</b>
                <sup />
                cells
              </span>
              <span>
                <b>{fmt(stats.samples_in_files ?? stats.success_samples)}</b>
                <sup />
                samples
              </span>
              <span>
                <b>{fmt(stats.studies_with_files ?? stats.series_count)}</b>
                <sup />
                GEO studies
              </span>
              {"species_count" in stats && (
                <span className="sp">
                  <b>{fmt((stats as unknown as { species_count: number }).species_count)}</b>
                  <sup />
                  species
                </span>
              )}
            </>
          )}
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
            {gate === "ai" ? (
              <>
                <h4>Sign in to keep using AI search</h4>
                <p>An account is free. You can also search without AI: words are then matched to the vocabulary only.</p>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setGate(null);
                      setAi(false);
                      const t = text.trim();
                      if (t) navigate(`/search?${new URLSearchParams({ q: t })}`);
                    }}
                  >
                    Search without AI
                  </button>
                  <button type="button" className="btn dark" onClick={() => (setGate(null), openSignIn({ reason: "AI search" }))}>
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

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// ── first visit ──────────────────────────────────────────────────────────────

function FirstVisit({ text, setText, submit, ai, setAi }: { text: string; setText: (v: string) => void; submit: (t?: string) => void; ai: boolean; setAi: (v: boolean) => void }) {
  return (
    <div className="frame empty">
      <p className="lede">Single-cell omics data, uniformly reprocessed</p>
      <Prompt value={text} onChange={setText} onSubmit={() => submit()} ai={ai} onAi={setAi} big />
      <table className="list">
        <caption>For example</caption>
        <tbody>
          {EXAMPLES.map((e) => (
            <tr key={e.q} style={{ cursor: "pointer" }} onClick={() => submit(e.q)}>
              <td>
                <Link to={`/search?${new URLSearchParams({ q: e.q })}`} onClick={(ev) => ev.preventDefault()}>
                  {e.q}
                </Link>
              </td>
              <td className="w">{e.why}</td>
              <td className="n">{fmt(e.cells)} cells</td>
              <td className="s">
                {e.studies} {e.studies === 1 ? "study" : "studies"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="from">
        <span>Use it from</span>
        <Link to="/docs/mcp">
          <Logo name="claude" /> Claude
        </Link>
        <Link to="/docs/mcp">
          <Logo name="openai" /> ChatGPT
        </Link>
        <Link to="/docs/mcp">
          <Logo name="googlegemini" /> Gemini
        </Link>
        <Link to="/docs/mcp">
          <Logo name="cursor" /> Cursor
        </Link>
        <Link to="/docs/access">
          <Logo name="python" /> Python
        </Link>
        <Link to="/docs/access">
          <Logo name="r" /> R
        </Link>
        <a href={GITHUB_REPO} target="_blank" rel="noreferrer">
          <Logo name="github" /> GitHub
        </a>
      </div>
    </div>
  );
}

// ── the answer ───────────────────────────────────────────────────────────────

type AnswerQuery = { data?: { answer: FindAnswer; ms: number }; isLoading: boolean; isFetching: boolean; error: unknown };

function Answer({ text, setText, submit, ai, setAi, answerQ, example, signedIn, low, setLow, onGate }: { text: string; setText: (v: string) => void; submit: (t?: string) => void; ai: boolean; setAi: (v: boolean) => void; answerQ: AnswerQuery; example?: Example; signedIn: boolean; low: boolean; setLow: (v: boolean) => void; onGate: () => void }) {
  const answer = answerQ.data?.answer;
  const wire = answer?.cube && "v" in answer.cube ? (answer.cube as CubeWire) : null;
  const cube = useMemo(() => (wire ? new Cube(wire) : null), [wire]);
  const [choices, setChoices] = useState<Choices>(noChoices);
  const [qcTick, setQcTick] = useState(0);
  // qcTick: the per-cell range shares inside the cube changed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rc = useMemo<Recount | null>(() => (cube ? cube.recount(choices) : null), [cube, choices, qcTick]);
  // timings of the last recount, for the page and the benchmark walks (window.__findTimings)
  useEffect(() => {
    if (!rc) return;
    const w = window as unknown as { __findTimings?: { recount: number[]; answer?: number } };
    w.__findTimings ??= { recount: [] };
    w.__findTimings.recount.push(rc.ms);
    w.__findTimings.answer = answerQ.data?.ms;
  }, [rc, answerQ.data?.ms]);

  // a sample of cells for the UMI and gene histograms (background; the page works without it)
  const sampleQ = useQuery({
    queryKey: ["find-sample", wire?.index_version, wire ? JSON.stringify(wire.scan) : ""],
    queryFn: ({ signal }) => cellSample(wire!, signal),
    enabled: !!wire?.scan,
    staleTime: 600_000,
    retry: 1,
  });
  const sample = sampleQ.data?.sample ?? null;

  // per-cell ranges: estimate at once from the sample, then the exact count from the cell index
  const qcReq = useRef(0);
  useEffect(() => {
    if (!cube) return;
    if (!choices.umi && !choices.genes) {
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
      rangeCount(cube.w, choices.umi, choices.genes, ctl.signal)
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
  }, [cube, sample, choices.umi, choices.genes]);

  const toggle = (field: string, key: number) =>
    setChoices((c) => {
      const out = new Set(c.out[field] ?? []);
      if (out.has(key)) out.delete(key);
      else out.add(key);
      return { ...c, out: { ...c.out, [field]: out } };
    });
  const only = (field: string, key: number) =>
    setChoices((c) => {
      const all = (rc?.fields[field] ?? []).map((v) => v.key).filter((k) => k !== key);
      if (field === "cell_type" && cube) {
        // keep the call and the calls under it
        const keep = new Set<number>([key]);
        let grew = true;
        while (grew) {
          grew = false;
          cube.w.cell_types.forEach((t, i) => {
            if (!keep.has(i) && keep.has(t.parent)) {
              keep.add(i);
              grew = true;
            }
          });
        }
        return { ...c, out: { ...c.out, [field]: new Set(all.filter((k) => !keep.has(k))) } };
      }
      return { ...c, out: { ...c.out, [field]: new Set(all) } };
    });
  const toggleStudy = (i: number) =>
    setChoices((c) => {
      const s = new Set(c.studies);
      if (s.has(i)) s.delete(i);
      else s.add(i);
      return { ...c, studies: s };
    });

  const err = answerQ.error as FindError | null;
  const readings = answer?.question?.readings ?? [];
  const total = rc?.cells ?? answer?.totals.cells ?? 0;

  const panel = (key: string, opts: { show?: number; tree?: boolean } = {}) => {
    const f = FIELDS.find((x) => x.key === key)!;
    const vals = rc?.fields[key] ?? [];
    if (!vals.length || (vals.length === 1 && !vals[0].out && key !== "cell_type" && key !== "disease" && key !== "tissue")) return null;
    return <Panel key={key} title={f.title} source={f.source} doc={f.doc} values={vals} total={total} onToggle={(k) => toggle(key, k)} onOnly={(k) => only(key, k)} show={opts.show ?? 5} tree={opts.tree} />;
  };
  // fields where every cell shares one value: said once, under the panels
  const constant = rc
    ? FIELDS.filter((f) => f.key !== "cell_type" && f.key !== "disease" && f.key !== "tissue")
        .map((f) => ({ f, vals: rc.fields[f.key] ?? [] }))
        .filter((x) => x.vals.length === 1 && !x.vals[0].out)
    : [];

  return (
    <div className="sheet">
      <div className="top">
        <Prompt value={text} onChange={setText} onSubmit={() => submit()} ai={ai && !example} onAi={setAi} busy={answerQ.isFetching} />
        {answerQ.isLoading && <Skeleton />}
        {err && (
          <div className="why">
            <b>No answer.</b> {err.message}
          </div>
        )}
        {answer && !wire && answer.cube && "skipped" in answer.cube && (
          <div className="why">
            <b>{fmt(answer.totals.cells)} cells</b> match, across {fmt(answer.totals.studies)} studies. That is too broad to break down here: add a cell type, tissue or disease to your question.
          </div>
        )}
        {answer && rc && cube && (
          <>
            <div className="headline">
              <Num className="n" value={rc.cells} />
              <span className="of">
                cells · {fmt(rc.samples)} samples · {fmt(rc.studies)} {rc.studies === 1 ? "study" : "studies"}
                {cube.qcBasis === "estimate" && " · about, until the cell index counts the ranges"}
              </span>
              <span className="t">
                <span className="hint" title="Click a row again to put it back. only keeps one value.">
                  <b>Click a row</b> to leave it out
                </span>
                <span>
                  <s style={{ background: "var(--inbar)" }} />
                  in your selection
                </span>
                <span>
                  <s style={{ background: "var(--outbar)" }} />
                  left out
                </span>
                <span className="ms mono">{Math.round(answerQ.data?.ms ?? 0)} ms</span>
              </span>
            </div>
            {readings.length > 0 && (
              <div className="tags" style={{ marginTop: 10 }}>
                {readings.map((r, i) => (
                  <span className="tag" key={i} title={`${r.field}: ${r.values.join(", ")}`}>
                    <b>{r.negated ? "not " : ""}{r.field === "age_years" ? `age ${r.min ?? ""}–${r.max ?? ""}` : r.labels.join(", ") || r.values.join(", ")}</b>
                    <span className="id">{r.values.filter((v) => /:/.test(v)).join(" ")}</span>
                  </span>
                ))}
                {answer.question?.source && answer.question.source !== "vocabulary" && <span className="tip">read with AI</span>}
              </div>
            )}
            <div className="panels">
              <div className="col">
                {panel("cell_type", { show: 10, tree: true })}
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
                {rc.age.known > 0 && (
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
                        <>age recorded for {fmt(rc.age.known)} of {fmt(total)} cells</>
                      )}
                    </p>
                    <RangeHist edges={[...rc.age.lo, rc.age.max + 1]} cells={rc.age.cells} range={choices.age} onRange={(r) => setChoices((c) => ({ ...c, age: r }))} unit="y" />
                    {(rc.age.unknown > 0 || choices.noAge) && (
                      <div className="bars" style={{ marginTop: 6 }}>
                        <Row v={{ key: NONE, id: null, label: "no exact age", cells: rc.age.unknown, out: !!choices.noAge }} total={total} onToggle={() => setChoices((c) => ({ ...c, noAge: !c.noAge }))} />
                      </div>
                    )}
                  </div>
                )}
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
            {constant.length > 0 && (
              <div className="const">
                <span>All {fmt(rc.samples)} samples</span>
                {constant.map((x) => (
                  <span key={x.f.key}>
                    {x.f.title.toLowerCase()} <b style={{ color: "var(--ink)", fontWeight: 500 }}>{x.vals[0].label}</b>
                  </span>
                ))}
                {constant.some((x) => x.f.key === "organism" && x.vals[0].label === "Homo sapiens") && <span>reference GRCh38-2024-A</span>}
              </div>
            )}
          </>
        )}
      </div>
      {answer && rc && cube && (
        <>
          <Rail cube={cube} rc={rc} choices={choices} setChoices={setChoices} base={answer.query.where} sample={sample} sampleLoading={sampleQ.isLoading && !!wire?.scan} q={text} example={example} signedIn={signedIn} low={low} setLow={setLow} onGate={onGate} />
          <div className="low">
            <Studies rc={rc} onToggle={toggleStudy} target={0} cube={cube} />
          </div>
        </>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div style={{ marginTop: 24 }}>
      <div className="shim" style={{ height: 36, width: 260 }} />
      <div className="panels" style={{ borderTop: 0 }}>
        {[0, 1, 2].map((c) => (
          <div className="col" key={c}>
            {[0, 1, 2, 3, 4].map((r) => (
              <div className="shim" key={r} style={{ height: 22, width: `${90 - r * 12}%` }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── studies ──────────────────────────────────────────────────────────────────

function Studies({ rc, onToggle }: { rc: Recount; onToggle: (i: number) => void; target: number; cube: Cube }) {
  const rows = rc.studyRows;
  const kept = rows.filter((r) => !r.out);
  // a broad answer has hundreds of studies: the largest first, every study left out, and the rest on request
  const [all, setAll] = useState(false);
  const SHOW = 25;
  const shownRows = all || rows.length <= SHOW + 5 ? rows : [...kept.slice(0, SHOW), ...rows.filter((r) => r.out)];
  const hidden = rows.length - shownRows.length;
  return (
    <div className="tb studies">
      <h3>
        <span>
          Studies
          <Q to="/docs/processing#combining-studies" />
        </span>
        <i>click a study to leave it out of the download</i>
      </h3>
      <table>
        <thead>
          <tr>
            <th className="acc" style={{ paddingLeft: 8 }}>
              Study
            </th>
            <th className="ti" />
            <th className="k num">Samples</th>
            <th className="c num" style={{ paddingRight: 8 }}>
              Cells
            </th>
          </tr>
        </thead>
        <tbody>
          {shownRows.map((r) => (
            <tr key={r.gse} className={r.out ? "off" : ""} onClick={() => onToggle(r.i)} aria-pressed={!r.out} title={r.out ? "Left out: click to put it back" : "Click to leave this study out"}>
              <td className="acc" style={{ paddingLeft: 8 }}>
                <a href={`/study/${r.gse}`} onClick={(e) => e.stopPropagation()} className="u">
                  {r.gse}
                </a>
                {r.year && <span>{r.year}</span>}
              </td>
              <td className="ti">{r.title ?? ""}</td>
              <td className="k num">{fmt(r.samples)}</td>
              <td className="c num" style={{ paddingRight: 8 }}>
                <Num value={r.cells} />
              </td>
            </tr>
          ))}
          {(hidden > 0 || all) && rows.length > SHOW + 5 && (
            <tr className="more">
              <td colSpan={4} style={{ paddingLeft: 8 }}>
                <button type="button" className="u" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "var(--ink-2)" }} onClick={() => setAll((v) => !v)}>
                  {all ? `Show the largest ${SHOW}` : `Show ${fmt(hidden)} more ${hidden === 1 ? "study" : "studies"}`}
                </button>
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td className="acc" colSpan={2} style={{ paddingLeft: 8 }}>
              <b>{kept.length}</b> of {rows.length} {rows.length === 1 ? "study" : "studies"}
            </td>
            <td className="k num">
              <b>{fmt(rc.samples)}</b>
            </td>
            <td className="c num" style={{ paddingRight: 8 }}>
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

// ── the rail: get these cells ────────────────────────────────────────────────

const STEPS = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000];

function Rail({ cube, rc, choices, setChoices, base, sample, sampleLoading, q, example, signedIn, low, setLow, onGate }: { cube: Cube; rc: Recount; choices: Choices; setChoices: (f: (c: Choices) => Choices) => void; base: unknown; sample: CellSample | null; sampleLoading: boolean; q: string; example?: Example; signedIn: boolean; low: boolean; setLow: (v: boolean) => void; onGate: () => void }) {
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

  // histograms of UMIs and genes per cell, over the cells passing every other choice
  const umiEdges = useMemo(() => logBins(100, 200000, 30), []);
  const geneEdges = useMemo(() => logBins(50, 15000, 30), []);
  const noRange = { ...choices, umi: null, genes: null };
  const umiHist = useMemo(() => (sample ? cellHist(cube, sample, rc, noRange, "umi", umiEdges) : []), [sample, rc, umiEdges]); // eslint-disable-line react-hooks/exhaustive-deps
  const geneHist = useMemo(() => (sample ? cellHist(cube, sample, rc, noRange, "genes", geneEdges) : []), [sample, rc, geneEdges]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = example?.groups;
  // groups: each group's cells; equal numbers when the question asked for them
  const per = groups ? groups.map((g) => g.gsms.reduce((k, gsm) => k + (rc.perSample[cube.w.samples.gsm.indexOf(gsm)] ?? 0), 0)) : [];
  const each = groups && example?.equal ? Math.floor(Math.min(target / groups.length, ...per.filter((x) => x > 0))) : 0;
  const perGroup = groups ? (each || Math.max(1, Math.round((target * Math.max(...per)) / (per.reduce((a, b) => a + b, 0) || 1)))) : 0;
  // the files of the download, planned before the click so the button says what they will hold
  const plan = useMemo(() => {
    const where = choicesWhere(base, cube, rc, choices);
    let parts: Part[];
    if (groups && target <= 10000) {
      // one file, a share for each group (split into a file per group if it is too much to read at once)
      parts = [{ where, maxCells: perGroup, groups: groups.map((g) => ({ name: g.name, where: { and: [where, { field: "sample", any: g.gsms }] }, gsms: g.gsms })) }];
    } else if (target <= 10000) parts = [{ where, maxCells: target, base: where, samples: planParts(cube, rc, target, Infinity)[0]?.samples }];
    else parts = planParts(cube, rc, target).map((p) => ({ where: { and: [where, { field: "sample", any: p.gsms }] }, maxCells: p.cells, base: where, samples: p.samples }));
    // files the export would refuse for holding too many values (dense cells), split before asking
    const sIdx = new Map(cube.w.samples.gsm.map((g, i) => [g, i]));
    const genesOf = (gsm: string) => Number(cube.w.samples.genes?.[sIdx.get(gsm) ?? -1]) || 2000;
    const cellsOf = (gsm: string) => rc.perSample[sIdx.get(gsm) ?? -1] ?? 0;
    return fitParts(parts, genesOf, cellsOf, !!example?.equal);
  }, [base, cube, rc, choices, groups, target, perGroup, example]);
  const shown = groups && target <= 10000 ? plan.reduce((a, p) => a + (p.groups ?? []).reduce((k, g) => k + Math.min(p.maxCells, (g.gsms ?? []).reduce((n, x) => n + (rc.perSample[cube.w.samples.gsm.indexOf(x)] ?? 0), 0)), 0), 0) : target;
  const download = async () => {
    if (!signedIn && downloads.count() >= FREE_DOWNLOADS) {
      onGate();
      return;
    }
    const parts = plan;
    const jobs = [...layers].flatMap((layer) => parts.map((p) => ({ layer, p })));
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

  const described = q || "these cells";
  const prompt = `With the singlet connector, find ${described}${Object.values(choices.out).some((s) => s.size) || choices.studies.size || choices.age || choices.noAge ? " (with the values I left out on singlet.bio removed)" : ""}, tell me how many there are and which studies they come from, and give me ${fmt(target)} of them.`;
  const file = fileName ?? "singlet_cells_….zip";
  const lines = READ_LINES[lang];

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
          <div className="box">{prompt}</div>
        </div>
      ) : (
        <>
          <div className="step" style={{ borderTop: 0, paddingTop: 0, marginTop: 14 }}>
            <div className="sh">
              <span>
                Cells <i>· sampled across {rc.studies} {rc.studies === 1 ? "study" : "studies"}</i>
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
            {target > 10000 && <div className="cap">{Math.ceil(target / 10000)} files of up to 10,000 cells</div>}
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
              <i>cells with layer</i>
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
                  <span className="cv">
                    {fmt(target)} of {fmt(target)}
                  </span>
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
            <p className="qline">Only samples that pass QC. Every cell is a called cell.</p>
            {cube.w.scan ? (
              <>
                <div className="hd" style={{ marginTop: 8 }}>
                  <span>UMIs per cell</span>
                  <span className="mono" style={{ fontSize: 11 }}>
                    {choices.umi ? `${fmt(choices.umi[0])}–${fmt(choices.umi[1])}` : "any"}
                  </span>
                </div>
                <RangeHist edges={umiEdges} cells={umiHist} range={choices.umi} onRange={(r) => setChoices((c) => ({ ...c, umi: r }))} loading={sampleLoading} height={36} fmtEdge={compact} />
                <div className="hd" style={{ marginTop: 8 }}>
                  <span>Genes per cell</span>
                  <span className="mono" style={{ fontSize: 11 }}>
                    {choices.genes ? `${fmt(choices.genes[0])}–${fmt(choices.genes[1])}` : "any"}
                  </span>
                </div>
                <RangeHist edges={geneEdges} cells={geneHist} range={choices.genes} onRange={(r) => setChoices((c) => ({ ...c, genes: r }))} loading={sampleLoading} height={36} fmtEdge={compact} />
                {sample && <p className="tip">Histograms drawn from {fmt(sample.s.length)} sampled cells; counts above are the cell index's.</p>}
              </>
            ) : (
              <p className="tip">Per-cell ranges work when the question names each cell field once.</p>
            )}
            <label className="opt" style={{ marginTop: 6 }}>
              <input type="checkbox" className="ck" checked={low} onChange={() => setLow(!low)} />
              <span className="nm">Include low-QC samples</span>
              <span />
            </label>
          </div>
          <div className="dock">
          <button type="button" className={`go${dl.kind === "done" ? " done" : ""}`} disabled={dl.kind === "getting" || dl.kind === "downloading"} onClick={download}>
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
        </>
      )}
    </aside>
  );
}

const compact = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));
