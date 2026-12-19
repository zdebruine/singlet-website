/**
 * Getting the cells on the page: the samples that hold them download whole and free, and the user's own computer keeps the matching
 * cells (owner decision 2026-12-19; src/lib/local-plan.ts). Two ways, in a panel over the page: a script for Python or R, or a request
 * for an assistant that runs code on the user's computer. Both load the same samples with the same filter. The panel says first what
 * will happen (download whole samples, keep the matching cells locally), then what it takes (studies, samples, size, the day's cap).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Download, Filter, FolderDown, Sparkles, X } from "lucide-react";
import type { Cube, Choices, Recount } from "@/lib/cube";
import type { Contrast } from "@/lib/contrasts";
import { LAYERS } from "@/lib/find-api";
import { assistantPrompt, filterWords, planFile, planLocal, pythonCode, rCode, sizeText } from "@/lib/local-plan";
import type { Take } from "@/lib/plan";
import type { SaidContrast } from "@/lib/prompt";
import { LIMITS } from "../../../functions/_shared/product-limits";
import { Badge } from "./Contrasts";
import { Copy, fmt, Logo } from "./parts";

export type Way = "code" | "ai";

/** What each way is, in the words of someone who has used neither. */
export const WAYS: { key: Way; title: string; sub: string; icon: ReactNode; body: string }[] = [
  {
    key: "code",
    title: "Load in Python or R",
    sub: "A script that filters on your computer",
    icon: (
      <span className="lg2">
        <img src="/logos/python.png" alt="" width={18} height={18} />
        <img src="/logos/r.png" alt="" width={18} height={18} />
      </span>
    ),
    body: "Paste it into a notebook or run it on a cluster. It downloads the samples whole and keeps the matching cells.",
  },
  {
    key: "ai",
    title: "Ask Claude or Codex",
    sub: "It runs the script for you",
    icon: <Sparkles size={17} aria-hidden="true" />,
    body: "Paste this request into an assistant that runs code on your computer. It loads the cells, then answers your question.",
  },
];

const AGENTS = [
  { key: "claude", label: "Claude Code", logo: "claude" as const },
  { key: "codex", label: "Codex", logo: "openai" as const },
  { key: "cursor", label: "Cursor", logo: "cursor" as const },
];

/** A question that asks for even shares ("50,000 balanced macrophages"): read as a sampling word, not a filter. */
export const BALANCED = /\b(balanced?|evenly|equally|equal numbers?)\b/i;
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

interface Props {
  open: Way | null;
  setOpen: (w: Way | null) => void;
  cube: Cube;
  rc: Recount;
  shared: Choices;
  contrasts: { x: Contrast; said: SaidContrast }[];
  /** what to take: the selection, or the shown comparison's two groups */
  takes: Take[];
  nth: number | null;
  question: string;
  signedIn: boolean;
  onSignIn: () => void;
  layers: Set<string>;
  setLayers: (f: (s: Set<string>) => Set<string>) => void;
  /** told what the panel would load as it stands, so the page's own button can say it */
  onPlan?: (p: Planned) => void;
}

/** What the page's button says: the cells, the studies they come from and their size. */
export interface Planned {
  cells: number;
  studies: number;
  bytes: number;
  ok: boolean;
  /** studies past the day's cap */
  over: number;
}

export function GetCells({ open, setOpen, cube, takes, nth, question, signedIn, onSignIn, layers, setLayers, onPlan }: Props) {
  const pair = takes.length === 2;
  const way = open ?? "code";
  const [lang, setLang] = useState<"python" | "r">("python");
  const cap = signedIn ? LIMITS.studiesPerDay.signedIn : LIMITS.studiesPerDay.signedOut;
  const plan = useMemo(() => planLocal(cube, takes, cap), [cube, takes, cap]);
  const opts = useMemo(() => ({ modalities: [...layers] }), [layers]);
  const ok = plan.samples.length > 0 && (!pair || plan.groups.every((g) => g.cells > 0));
  useEffect(() => onPlan?.({ cells: plan.cells, studies: plan.studies.length, bytes: plan.bytes, ok, over: plan.over.studies }), [onPlan, plan, ok]);

  const code = useMemo(() => (lang === "python" ? pythonCode(plan, opts) : rCode(plan, opts)), [lang, plan, opts]);
  const prompt = useMemo(() => assistantPrompt(plan, opts, question.trim() || null), [plan, opts, question]);
  const origin = typeof window === "undefined" || /localhost|127\.0\.0\.1/.test(window.location.origin) ? "https://singlet.bio" : window.location.origin;
  const saveList = () => {
    const blob = new Blob([planFile(plan, opts, origin)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "singlet_samples.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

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

  const way_ = WAYS.find((w) => w.key === way)!;
  const share = plan.cells + plan.over.cells > 0 ? plan.cells / (plan.cells + plan.over.cells) : 1;

  return (
    <div className={`drawer${isOpen ? " open" : ""}`} aria-hidden={!isOpen} hidden={!isOpen}>
      <div className="shade" onClick={() => setOpen(null)} />
      <div ref={box} className="dpanel" role="dialog" aria-modal="true" aria-labelledby="get-h" tabIndex={-1}>
        <div className="dh">
          <h2 id="get-h">
            {pair ? (nth ? `Get comparison ${nth}` : "Get this comparison") : "Get these cells"}
            <small>
              {fmt(plan.cells)} cells{pair ? " in both groups" : ""} · {plural(plan.studies.length, "study", "studies")} · about {sizeText(plan.bytes)}
            </small>
          </h2>
          <button type="button" className="ibtn" aria-label="Close" onClick={() => setOpen(null)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <ol className="how" aria-label="How it works">
          <li>
            <FolderDown size={18} aria-hidden="true" />
            <b>Whole samples download free</b>
            <span>
              {plural(plan.samples.length, "sample", "samples")}, about {sizeText(plan.bytes)}
            </span>
          </li>
          <li>
            <Filter size={18} aria-hidden="true" />
            <b>Your computer keeps the matches</b>
            <span>{pair ? "Each cell named by its group" : `${fmt(plan.cells)} cells`}</span>
          </li>
          <li>
            <Download size={18} aria-hidden="true" />
            <b>One file to analyze</b>
            <span>AnnData, SingleCellExperiment or Seurat</span>
          </li>
        </ol>
        {plan.over.studies > 0 ? (
          <p className="cap warn">
            These cells come from {plural(plan.of, "study", "studies")}. The {fmt(plan.cap)} with the most matching cells hold {Math.round(100 * share)}% of them, and you
            can load {fmt(plan.cap)} a day{" "}
            {signedIn ? (
              "."
            ) : (
              <>
                without an account.{" "}
                <button type="button" className="lnk" onClick={onSignIn}>
                  Sign in to load up to {fmt(LIMITS.studiesPerDay.signedIn)}
                </button>
                .
              </>
            )}
          </p>
        ) : (
          <p className="cap">
            Free: {fmt(LIMITS.studiesPerDay.signedOut)} studies a day, or {fmt(LIMITS.studiesPerDay.signedIn)} with an account.
          </p>
        )}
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
          {way === "code" && (
            <div className="step">
              <div className="langs" role="radiogroup" aria-label="Language">
                {(["python", "r"] as const).map((l) => (
                  <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => setLang(l)}>
                    <Logo name={l} size={14} /> {l === "r" ? "R" : "Python"}
                  </button>
                ))}
              </div>
              <div className="snip">
                <Copy text={code} />
                <pre className="fx-scroll">{code}</pre>
              </div>
            </div>
          )}
          {way === "ai" && (
            <>
              <div className="step">
                <h3>1. Open an assistant that runs code on your computer</h3>
                <div className="agents">
                  {AGENTS.map((a) => (
                    <span key={a.key}>
                      <Logo name={a.logo} size={15} /> {a.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="step">
                <h3>
                  2. Paste this request <Copy text={prompt} />
                </h3>
                <div className="box pre fx-scroll">{prompt}</div>
              </div>
            </>
          )}
          {pair && (
            <ul className="gs">
              {plan.groups.map((g, i) => (
                <li key={i}>
                  <Badge side={i ? "b" : "a"} /> {g.name} <b>{fmt(g.cells)}</b>
                </li>
              ))}
            </ul>
          )}
          <details className="step">
            <summary>What the code keeps</summary>
            <ul className="kept">
              {plan.groups.flatMap((g) => filterWords(g.filter).map((w) => <li key={`${g.slug}-${w}`}>{pair ? `${g.name}: ${w}` : w}</li>))}
              {plan.groups.every((g) => filterWords(g.filter).length === 0) && <li>Every cell of these samples</li>}
            </ul>
          </details>
          <details className="step">
            <summary>What to load</summary>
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
          </details>
          <div className="foot">
            <button type="button" className="lnk" onClick={saveList}>
              Save the sample list
            </button>
            <Link to="/docs#downloads" className="u">
              Why whole samples
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
