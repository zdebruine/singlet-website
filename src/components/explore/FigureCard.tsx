/** A figure of the analysis pages: title from the numbers, how to read it, the drawing, what it rests on, and three ways on from it. */
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import * as Popover from "@radix-ui/react-popover";
import { ArrowUpRight, Check, ChevronDown, Copy, Download, Link2, Sparkles, X } from "lucide-react";
import type { StudyAsk } from "@/lib/study-prompts";
import { download, figureSvg, pngOf } from "@/lib/explore/save-figure";

/** Gene names in italics wherever the text has them. */
export function Genes({ text, genes = [] }: { text: string; genes?: string[] }) {
  if (!genes.length) return <>{text}</>;
  const re = new RegExp(`(?<![\\w-])(${[...genes].sort((a, b) => b.length - a.length).map((g) => g.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-])`);
  return <>{text.split(re).map((t, i) => (i % 2 ? <i key={i}>{t}</i> : t))}</>;
}

const copyText = (text: string, done: () => void) => void navigator.clipboard?.writeText(text).then(done);

export function AssistantButton({ asks }: { asks: StudyAsk[] }) {
  const [at, setAt] = useState(0);
  const [copied, setCopied] = useState(false);
  const a = asks[at] ?? asks[0];
  return (
    <Popover.Root>
      <Popover.Trigger className="bt sm asst">
        <Sparkles size={13} aria-hidden="true" /> Continue with your assistant
      </Popover.Trigger>
      <Popover.Content className="pop wide" align="end" sideOffset={6} collisionPadding={12}>
        <div className="ph">
          <h2>Continue with your assistant</h2>
          <Popover.Close aria-label="Close"><X size={16} /></Popover.Close>
        </div>
        <div className="pb">
          <div role="radiogroup" aria-label="Question" className="opts">
            {asks.map((x, i) => (
              <button key={x.key} type="button" role="radio" aria-checked={i === at} className={i === at ? "opt on" : "opt"} onClick={() => setAt(i)}>
                <i aria-hidden="true" />
                {x.title}
              </button>
            ))}
          </div>
          <pre className="codebox long">{a.prompt}</pre>
          <div className="row2">
            <button type="button" className="bt sm k" onClick={() => copyText(a.prompt, () => { setCopied(true); setTimeout(() => setCopied(false), 1600); })}>
              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
            </button>
            <a className="bt sm" href={`https://claude.ai/new?q=${encodeURIComponent(a.prompt)}`} target="_blank" rel="noopener noreferrer">
              Open in Claude <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </div>
          <p className="tiny">
            For Claude, ChatGPT or any assistant that has the singlet connector. <Link to="/docs/mcp#setup" className="u">Set up the connector</Link>
          </p>
        </div>
      </Popover.Content>
    </Popover.Root>
  );
}

interface Props {
  title: string;
  genes?: string[];
  cap: ReactNode;
  /** the unit, the numbers and the method behind the figure */
  meta: string;
  /** file name without its ending */
  name: string;
  table?: () => string;
  asks?: StudyAsk[];
  /** link to the figure; the page's own address when left out */
  href?: string;
  children: ReactNode;
}
export function FigureCard({ title, genes, cap, meta, name, table, asks, href, children }: Props) {
  const body = useRef<HTMLDivElement>(null);
  const [linked, setLinked] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const link = () => (href ? new URL(href, window.location.origin).href : window.location.href);
  const save = async (kind: "svg" | "png") => {
    const svgs = [...(body.current?.querySelectorAll<SVGSVGElement>("svg[role=img]") ?? [])];
    if (!svgs.length) return setFailed("the figure is still loading");
    setFailed(null);
    try {
      const f = figureSvg(svgs, title, `${meta} · ${link()}`);
      download(`${name}.${kind}`, kind === "svg" ? new Blob([f.text], { type: "image/svg+xml" }) : await pngOf(f));
    } catch {
      setFailed("the picture could not be saved; try SVG");
    }
  };
  return (
    <figure className="fig">
      <figcaption className="hd">
        <h3><Genes text={title} genes={genes} /></h3>
        <p className="cap">{cap}</p>
      </figcaption>
      <div className="body" ref={body}>{children}</div>
      <div className="ft">
        <span className="meta">{meta}{failed && <span role="alert"> · {failed}</span>}</span>
        <span className="acts">
          <Popover.Root>
            <Popover.Trigger className="bt sm">
              <Download size={13} aria-hidden="true" /> Download <ChevronDown size={12} aria-hidden="true" />
            </Popover.Trigger>
            <Popover.Content className="pop menu" align="end" sideOffset={6} collisionPadding={12}>
              <Popover.Close onClick={() => void save("png")}>Picture <small>PNG</small></Popover.Close>
              <Popover.Close onClick={() => void save("svg")}>Vector <small>SVG</small></Popover.Close>
              {table && <Popover.Close onClick={() => download(`${name}.csv`, new Blob([table()], { type: "text/csv" }))}>Numbers <small>CSV</small></Popover.Close>}
            </Popover.Content>
          </Popover.Root>
          <button type="button" className="bt sm" onClick={() => copyText(link(), () => { setLinked(true); setTimeout(() => setLinked(false), 1600); })}>
            {linked ? <Check size={13} aria-hidden="true" /> : <Link2 size={13} aria-hidden="true" />} {linked ? "Copied" : "Link"}
          </button>
          {asks && asks.length > 0 && <AssistantButton asks={asks} />}
        </span>
      </div>
    </figure>
  );
}

export interface Choice {
  key: string;
  label: string;
  note?: string;
  /** indented under the choice above it */
  under?: boolean;
  off?: boolean;
}
/** One thing the page is set to, and the list to change it. */
export function Pill({ name, value, italic, choices, current, onPick, onClear, find }: { name: string; value: string; italic?: boolean; choices: Choice[]; current?: string | null; onPick: (key: string) => void; onClear?: () => void; find?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const shown = q ? choices.filter((c) => c.label.toLowerCase().includes(q.toLowerCase())) : choices;
  return (
    <span className="pill on">
      <Popover.Root open={open} onOpenChange={(v) => (setOpen(v), setQ(""))}>
        <Popover.Trigger>
          {name}: <b className={italic ? "gene" : undefined}>{value}</b> <ChevronDown size={12} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Content className="pop" align="start" sideOffset={8} collisionPadding={12}>
          {find && <input className="find" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a ${name.toLowerCase()}`} aria-label={`Find a ${name.toLowerCase()}`} />}
          <ul className="choices">
            {shown.map((c) => (
              <li key={c.key}>
                <button type="button" aria-pressed={c.key === current} disabled={c.off} className={c.under ? "under" : undefined} onClick={() => (onPick(c.key), setOpen(false))}>
                  <span>{c.label}</span>
                  {c.note && <small>{c.note}</small>}
                </button>
              </li>
            ))}
            {!shown.length && <li className="none">Nothing matches</li>}
          </ul>
        </Popover.Content>
      </Popover.Root>
      {onClear && <button type="button" className="x" aria-label={`Clear ${name.toLowerCase()}`} onClick={onClear}><X size={13} /></button>}
    </span>
  );
}

/** Gene search over the study's own gene list, first letters first. */
export function GeneField({ find, onPick, label = "Gene symbol or Ensembl id" }: { find: (q: string) => string[]; onPick: (gene: string) => void; label?: string }) {
  const [q, setQ] = useState("");
  const [none, setNone] = useState(false);
  const hits = q.trim() ? find(q.trim()) : [];
  const take = (g: string) => (onPick(g), setQ(""), setNone(false));
  return (
    <form className="genefield" role="search" onSubmit={(e) => { e.preventDefault(); if (hits[0]) take(hits[0]); else setNone(!!q.trim()); }}>
      <input value={q} onChange={(e) => (setQ(e.target.value), setNone(false))} placeholder={label} aria-label={label} autoComplete="off" spellCheck={false} />
      {hits.length > 0 && (
        <ul className="pop hits">
          {hits.map((g) => <li key={g}><button type="button" onClick={() => take(g)}>{g}</button></li>)}
        </ul>
      )}
      {none && <p role="alert" className="tiny">No gene of this reference has that name.</p>}
    </form>
  );
}

export function Seg<T extends string>({ label, options, value, onPick }: { label: string; options: [T, string, boolean?][]; value: T; onPick: (v: T) => void }) {
  return (
    <span className="seg big" role="group" aria-label={label}>
      {options.map(([k, t, off]) => <button key={k} type="button" disabled={off} aria-pressed={k === value} onClick={() => onPick(k)}>{t}</button>)}
    </span>
  );
}
