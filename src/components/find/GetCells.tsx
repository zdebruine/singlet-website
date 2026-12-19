/**
 * The three ways to take the cells on the page, in a panel over it: a file to download, an AI assistant that loads them through the
 * singlet connector, or a script for Python or R. Each says what it is before it asks for anything. The panel stays mounted while it is
 * closed, so a download keeps running.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Download, Sparkles, X } from "lucide-react";
import { readAmount } from "../../../functions/_shared/cells/amount";
import type { Cube, Choices, Recount } from "@/lib/cube";
import type { Contrast } from "@/lib/contrasts";
import { busy, runDownload, type DlState } from "@/lib/download";
import { downloads, FILE_LAYERS, FindError, FREE_DOWNLOADS, LAYERS } from "@/lib/find-api";
import { MCP_URL } from "@/lib/mcp-snippets";
import { codeFor, fileAsks, groupSlugs, planDownload, type Take } from "@/lib/plan";
import { contrastPrompt, promptFor, type SaidContrast } from "@/lib/prompt";
import { LIMITS } from "../../../functions/_shared/product-limits";
import { UsageMeter } from "@/components/UsageMeter";
import { Badge } from "./Contrasts";
import { Copy, fmt, Logo, Num, pctText, Q, SearchMark } from "./parts";

export type Way = "files" | "ai" | "code";

/** What each way is, in the words of someone who has used none of them. */
export const WAYS: { key: Way; title: string; sub: string; icon: ReactNode; body: string; need: string }[] = [
  {
    key: "files",
    title: "Download a file",
    sub: "Counts and labels in a zip",
    icon: <Download size={17} aria-hidden="true" />,
    body: "A zip file on your computer with the gene counts, each cell's labels and what is known about its sample. Open it in Python, R, or any tool that reads 10x files.",
    need: `Free. ${FREE_DOWNLOADS} downloads without an account.`,
  },
  {
    key: "ai",
    title: "Analyze with AI",
    sub: "In Claude, ChatGPT or others",
    icon: <Sparkles size={17} aria-hidden="true" />,
    body: "Assistants such as Claude and ChatGPT can read this atlas through a connector. You add it once, then ask in plain words: the assistant loads these cells, runs the analysis and shows you the result. You do not need to write code.",
    need: "Free with an account. Sign in with Google or GitHub when the assistant asks.",
  },
  {
    key: "code",
    title: "Load in Python or R",
    sub: "A script for your notebook",
    icon: (
      <span className="lg2">
        <img src="/logos/python.png" alt="" width={18} height={18} />
        <img src="/logos/r.png" alt="" width={18} height={18} />
      </span>
    ),
    body: "A short script for your own notebook or cluster. It asks for exactly these cells, so every run gets the same ones.",
    need: "Free with an account. The script needs an API key, which you make on your account page.",
  },
];

const ASSISTANTS = [
  { key: "claude", label: "Claude", logo: "claude" as const, how: "In Claude, open Settings, then Connectors, then Add custom connector. Paste the address and sign in when asked." },
  { key: "chatgpt", label: "ChatGPT", logo: "openai" as const, how: "In ChatGPT, open Settings, then Connectors, then Create (this needs developer mode). Paste the address and sign in when asked." },
  { key: "gemini", label: "Gemini", logo: "googlegemini" as const, how: "In the Gemini command line, add the address under mcpServers in settings.json, then sign in when asked." },
  { key: "cursor", label: "Cursor", logo: "cursor" as const, how: "In Cursor, open Settings, then MCP, then Add new server. Paste the address and sign in when asked." },
];

const READ_LINES = {
  python: { install: "pip install -U singlet", read: (f: string) => `adata = singlet.read_cells("${f}")`, note: "AnnData, with every cell's labels and sample facts in .obs" },
  r: { install: 'remotes::install_github("Singlet-Bio/singlet", subdir = "r")', read: (f: string) => `sce <- singlet::read_cells("${f}")`, note: 'SingleCellExperiment; as = "seurat" for Seurat' },
};

/** A question that asks for even shares ("50,000 balanced macrophages"). */
export const BALANCED = /\b(balanced?|evenly|equally|equal numbers?)\b/i;
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

interface Props {
  open: Way | null;
  setOpen: (w: Way | null) => void;
  cube: Cube;
  rc: Recount;
  /** the bar's choices, and the comparisons on the page */
  shared: Choices;
  contrasts: { x: Contrast; said: SaidContrast }[];
  /** what a download takes: the selection, or the shown comparison's two groups */
  takes: Take[];
  /** the number of the shown comparison, when there are more */
  nth: number | null;
  /** the question asked: it may say how many cells, and whether to balance them */
  question: string;
  equalAsked?: boolean;
  signedIn: boolean;
  onSignIn: () => void;
  gated: () => boolean;
  layers: Set<string>;
  setLayers: (f: (s: Set<string>) => Set<string>) => void;
  /** told what a download would take as the panel stands, so the page's own button can say it */
  onPlan?: (p: Planned) => void;
}

/** What the download button would take: how many cells, whether there is anything to take, and whether it needs an account. */
export interface Planned {
  cells: number;
  ok: boolean;
  locked: boolean;
}

export function GetCells({ open, setOpen, cube, rc, shared, contrasts, takes, nth, question, equalAsked, signedIn, onSignIn, gated, layers, setLayers, onPlan }: Props) {
  const pair = takes.length === 2;
  const way = open ?? "files";
  const [tab, setTab] = useState("claude");
  const [lang, setLang] = useState<"python" | "r">("python");
  const [want, setWant] = useState(10000);
  // each study the same number of cells, or every cell the same chance; and, in a comparison, as many from each group
  const [even, setEven] = useState(false);
  const [equal, setEqual] = useState(true);
  useEffect(() => {
    const said = readAmount(question).amount;
    if (said) setWant(said);
    setEven(BALANCED.test(question));
  }, [question]);
  useEffect(() => {
    if (equalAsked) setEqual(true);
  }, [equalAsked]);
  const [dl, setDl] = useState<DlState>({ kind: "idle" });
  const [done, setDone] = useState<{ names: string[]; cells: number } | null>(null);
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

  const plan = useMemo(() => planDownload(cube, takes, { want, even, equal }), [cube, takes, want, even, equal]);
  const { steps, cells: shown, sets } = plan;
  const pos = Math.max(0, steps.findIndex((s) => s >= plan.target));
  // any change to the selection makes the last download stale
  useEffect(() => {
    setDl((d) => (d.kind === "done" || d.kind === "error" ? { kind: "idle" } : d));
  }, [plan, layers]);

  const download = async () => {
    if (gated()) return;
    const ctl = new AbortController();
    abort.current = ctl;
    const names: string[] = [];
    let cells = 0;
    const slugs = groupSlugs(sets.map((s) => s.name ?? ""));
    try {
      for (const [i, s] of sets.entries()) {
        const r = await runDownload(s.parts, [...layers], ctl.signal, setDl, sets.length > 1 ? slugs[i] : undefined);
        if (r.kind !== "done") throw new Error("The download stopped.");
        names.push(r.name);
        cells += r.cells;
        if (i === sets.length - 1) setDl(r);
      }
      downloads.bump();
      setDone({ names, cells });
    } catch (e) {
      if ((e as Error).name === "AbortError") setDl({ kind: "idle" });
      else {
        const code = e instanceof FindError ? (e.body as { error?: string } | undefined)?.error : undefined;
        setDl({ kind: "error", message: (e as Error).message, signIn: !signedIn && (code === "allowance_used" || code === "sign_in_required") });
      }
    }
  };

  const prompt = useMemo(() => (contrasts.length ? contrastPrompt(cube, shared, contrasts.map((c) => c.said), { amount: shown, equal }) : promptFor(cube, shared, rc, { amount: shown })), [contrasts, cube, shared, rc, shown, equal]);
  const origin = typeof window === "undefined" || /localhost|127\.0\.0\.1/.test(window.location.origin) ? "https://singlet.bio" : window.location.origin;
  const code = useMemo(() => codeFor(lang, fileAsks(sets), [...layers], origin), [lang, sets, layers, origin]);
  const lines = READ_LINES[lang];
  const files = dl.kind === "done" && done ? done.names : ["singlet_cells_….zip"];

  // the panel takes the keyboard while it is open, and gives it back
  const box = useRef<HTMLDivElement>(null);
  const shut = useRef(setOpen);
  shut.current = setOpen;
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    const from = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") shut.current(null);
      if (e.key !== "Tab" || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),input,select,summary")].filter((x) => x.offsetParent !== null);
      if (!all.length) return;
      const at = document.activeElement;
      if (e.shiftKey && (at === all[0] || at === box.current)) {
        e.preventDefault();
        all[all.length - 1].focus();
      } else if (!e.shiftKey && at === all[all.length - 1]) {
        e.preventDefault();
        all[0].focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      from?.focus?.();
    };
  }, [isOpen]);

  const langs = (
    <div className="langs" role="radiogroup" aria-label="Language">
      {(["python", "r"] as const).map((l) => (
        <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => setLang(l)}>
          <Logo name={l} size={14} /> {l === "r" ? "R" : "Python"}
        </button>
      ))}
    </div>
  );
  const way_ = WAYS.find((w) => w.key === way)!;
  // a large download needs an account (the server refuses it too)
  const locked = !signedIn && shown > LIMITS.downloadCells.signedOut;

  const ok = sets.length > 0;
  useEffect(() => onPlan?.({ cells: shown, ok, locked }), [onPlan, shown, ok, locked]);

  const amount = (
    <div className="step">
      <div className="sh">
        <label htmlFor="amount">How many cells</label>
        <b>
          <Num value={shown} />
        </b>
      </div>
      <input id="amount" type="range" className="one" min={0} max={steps.length - 1} value={pos} aria-valuetext={`${fmt(shown)} cells`} style={{ ["--p" as string]: `${steps.length > 1 ? (100 * pos) / (steps.length - 1) : 100}%` }} onChange={(e) => setWant(steps[Number(e.target.value)])} />
      {pair ? (
        <>
          <div className="draw" role="radiogroup" aria-label="Cells from each group">
            <label>
              <input type="radio" name="equal" checked={equal} onChange={() => setEqual(true)} /> The same number from each group
            </label>
            <label>
              <input type="radio" name="equal" checked={!equal} onChange={() => setEqual(false)} /> In proportion to the groups
            </label>
          </div>
          <ul className="gs">
            {takes.map((t, i) => (
              <li key={i}>
                <Badge side={i ? "b" : "a"} /> {t.name} <b>{fmt(plan.each[i] ?? 0)}</b>
              </li>
            ))}
          </ul>
          <p className="tip">{plan.sets.length === 1 ? "A column in the file names each cell's group." : "Each group is a file of its own."}</p>
        </>
      ) : (
        <>
          <div className="draw" role="radiogroup" aria-label="How the cells are drawn" hidden={rc.studies < 2}>
            <label>
              <input type="radio" name="draw" checked={!even} onChange={() => setEven(false)} /> Every cell the same chance
            </label>
            <label>
              <input type="radio" name="draw" checked={even} onChange={() => setEven(true)} /> Balanced across studies
            </label>
          </div>
          <p className="tip" hidden={!rc.cells}>
            From {!even && <>{plural(plan.samples, "sample", "samples")} in </>}
            {fmt(plan.studies)} of {plural(plan.of, "study", "studies")}.
            {even ? <> About {fmt(plan.target / Math.max(1, plan.studies))} cells from each study, fewer where a study has fewer.</> : plan.studies > 1 && plan.top >= 0.25 && <> About {pctText(plan.top)} of them from the largest study.</>}
            <Q to="/docs/search#sample" title="How the cells of a download are drawn" />
          </p>
        </>
      )}
    </div>
  );

  return (
    <div className={`drawer${isOpen ? " open" : ""}`} aria-hidden={!isOpen} hidden={!isOpen}>
      <div className="shade" onClick={() => setOpen(null)} />
      <div ref={box} className="dpanel" role="dialog" aria-modal="true" aria-labelledby="get-h" tabIndex={-1}>
        <div className="dh">
          <h2 id="get-h">
            {pair ? nth ? `Get comparison ${nth}` : "Get this comparison" : "Get these cells"}
            <small>
              {fmt(takes.reduce((a, t) => a + t.t.cells, 0))} cells{pair ? " in both groups" : ` in ${plural(rc.studies, "study", "studies")}`}
            </small>
          </h2>
          <button type="button" className="ibtn" aria-label="Close" onClick={() => setOpen(null)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="ways" role="tablist" aria-label="Ways to get the cells">
          {WAYS.map((w) => (
            <button key={w.key} type="button" role="tab" id={`way-${w.key}-tab`} aria-selected={way === w.key} aria-controls="way" onClick={() => setOpen(w.key)}>
              {w.icon}
              <b>{w.title}</b>
            </button>
          ))}
        </div>
        <div className="db" role="tabpanel" id="way" aria-labelledby={`way-${way}-tab`}>
          <p className="wayi">{way_.body}</p>
          <p className="wayn">{way_.need}</p>
          {way === "files" && (
            <>
              {amount}
              {locked && <p className="tip">Downloads of more than {fmt(LIMITS.downloadCells.signedOut)} cells need an account. It is free.</p>}
              <button type="button" className={`go${dl.kind === "done" ? " done" : ""}`} disabled={busy(dl) || !shown || !sets.length} onClick={locked ? onSignIn : download}>
                {dl.kind === "idle" && (locked ? <>Sign in to download {fmt(shown)} cells</> : sets.length ? <>Download {fmt(shown)} cells</> : pair ? <>Both groups need cells</> : <>No cells to download</>)}
                {dl.kind === "error" && <>Try again</>}
                {dl.kind === "getting" && (
                  <>
                    <SearchMark size={14} busy light />
                    Finding the cells{waited >= 5 ? ` · ${waited} s` : ""}
                    {dl.parts > 1 ? ` · file ${dl.part} of ${dl.parts}` : ""}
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
                {dl.kind === "done" && done && <>✓ Downloaded {fmt(done.cells)} cells</>}
              </button>
              {dl.kind === "error" && (
                <p className="err" role="alert">
                  {dl.message}{" "}
                  {dl.signIn && (
                    <button type="button" className="lnk" onClick={onSignIn}>
                      Sign in
                    </button>
                  )}
                </p>
              )}
              <UsageMeter refreshKey={dl.kind === "done" || dl.kind === "error" ? dl.kind : ""} className="mt-3" />
              {dl.kind === "getting" && waited >= 5 && <p className="tip">The cells are read from each sample's own file before the download starts, which can take a minute.</p>}
              {dl.kind === "done" && done && done.cells < 0.98 * shown && (
                <p className="tip">
                  The samples drawn gave {fmt(done.cells)} of the {fmt(shown)} cells asked for.
                </p>
              )}
              <details className="step" open={dl.kind === "done" || undefined}>
                <summary>Open the file in Python or R</summary>
                {langs}
                <div className="ln">
                  <code>{lines.install}</code>
                  <Copy text={lines.install} />
                </div>
                {files.map((f) => (
                  <div className="ln" key={f} title={lines.note}>
                    <code>{lines.read(f)}</code>
                    <Copy text={lines.read(f)} />
                  </div>
                ))}
                <p className="tip">
                  {lines.note}.
                  <Q to="/docs#cells" title="Reading the file" />
                </p>
              </details>
              <details className="step">
                <summary>What the file holds</summary>
                <div className="layers">
                  {LAYERS.map((l) => (
                    <label key={l.key}>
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
                      <span>{l.label}</span>
                      <i>{l.gloss}</i>
                    </label>
                  ))}
                </div>
                <p className="tip">
                  Every gene, and a folder for each kind of count.
                  <Q to="/docs/processing#layers" title="What each layer holds" /> The Python and R packages also read, from each sample's own file: {FILE_LAYERS.join(", ")}.
                </p>
              </details>
            </>
          )}
          {way === "ai" && (
            <>
              <div className="step">
                <h3>1. Add singlet.bio to your assistant, once</h3>
                <div className="langs" role="radiogroup" aria-label="Assistant">
                  {ASSISTANTS.map((a) => (
                    <button key={a.key} type="button" role="radio" aria-checked={tab === a.key} onClick={() => setTab(a.key)}>
                      <Logo name={a.logo} size={15} /> {a.label}
                    </button>
                  ))}
                </div>
                <div className="ln">
                  <code>{MCP_URL}</code>
                  <Copy text={MCP_URL} />
                </div>
                <p className="tip">
                  {ASSISTANTS.find((a) => a.key === tab)!.how}{" "}
                  <Link to="/docs/mcp#setup" className="u">
                    Every step
                  </Link>
                </p>
              </div>
              <div className="step">
                <h3>
                  2. Paste this request, or ask in your own words <Copy text={prompt} />
                </h3>
                <div className="box pre fx-scroll">{prompt}</div>
              </div>
              {amount}
            </>
          )}
          {way === "code" && (
            <>
              {amount}
              <div className="step">
                {langs}
                <p className="tip">
                  The script reads your API key from <code>SINGLET_API_KEY</code>:{" "}
                  {signedIn ? (
                    <Link to="/account" className="u">
                      make one on your account page
                    </Link>
                  ) : (
                    <button type="button" className="lnk" onClick={onSignIn}>
                      sign in to make one
                    </button>
                  )}
                  .<Q to="/docs#api-keys" title="API keys" />
                </p>
                <div className="snip">
                  <Copy text={code} />
                  <pre className="fx-scroll">{code}</pre>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
