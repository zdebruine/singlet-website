/**
 * /analyze — grab cells, group them, chat with them, keep what works and export a document. Not linked from the navigation yet.
 *
 * Compute runs in this browser or on a machine the user connects (/analyze/connect); singlet.bio serves the data and routes jobs.
 * Groups are the site's shared groups (src/lib/groups.ts), so groups kept on the search page appear here too. Chat history and pins
 * stay in this browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Cpu, FileDown, FileCode2, MonitorSmartphone, RefreshCw, Trash2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useGroups } from "@/lib/groups";
import { CellsPanel } from "@/components/analyze/CellsPanel";
import { ChatPanel, type ChatItem } from "@/components/analyze/ChatPanel";
import { BrowserTarget, ConnectedTarget, listConnected, type ComputeTarget, type ConnectedTargetRow } from "@/lib/workspace/targets";
import { documentPdf, latexBundle, type DocModel, type Pin } from "@/lib/workspace/doc";
import { documentFigures } from "@/lib/workspace/figures";
import { PlotView } from "@/lib/workspace/plot-adapter";
import type { ResultEnvelope } from "@/lib/workspace/types";
import type { TargetInfo } from "../../functions/_shared/workspace/tools";

const KEY = "singlet.analyze.v1";

function load(): { items: ChatItem[]; pins: Pin[]; title: string } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as { items?: ChatItem[]; pins?: Pin[]; title?: string } | null;
    return { items: (v?.items ?? []).map((x) => (x.role === "assistant" && x.kind === "tool" && x.state === "running" ? { ...x, state: "planned" as const } : x)), pins: v?.pins ?? [], title: v?.title ?? "" };
  } catch {
    return { items: [], pins: [], title: "" };
  }
}

const download = (blob: Blob, name: string) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};

export default function Analyze() {
  usePageMeta({ title: "Analyze cells — singlet.bio", description: "Group cells from the atlas and analyze them in your browser or on your own machine.", noindex: true });
  const { groups, add, remove, rename } = useGroups();
  const [items, setItemsState] = useState<ChatItem[]>([]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [ready, setReady] = useState(false);
  const browser = useRef(new BrowserTarget());
  const [connected, setConnected] = useState<ConnectedTargetRow[]>([]);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [tab, setTab] = useState<"cells" | "chat" | "doc">("chat");
  const [pdfMs, setPdfMs] = useState<number | null>(null);

  useEffect(() => {
    const s = load();
    setItemsState(s.items);
    setPins(s.pins);
    setDocTitle(s.title);
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      // results with large tables are kept, but a session over a few MB stops saving rather than failing
      const s = JSON.stringify({ items, pins, title: docTitle });
      if (s.length < 4_000_000) localStorage.setItem(KEY, s);
    } catch {
      /* private mode or full: this page keeps them until it closes */
    }
  }, [items, pins, docTitle, ready]);

  const refreshTargets = useCallback(() => {
    listConnected()
      .then((r) => {
        setSignedIn(r.signedIn);
        setConnected(r.targets);
      })
      .catch(() => setSignedIn(false));
  }, []);
  useEffect(refreshTargets, [refreshTargets]);

  const setItems = useCallback((f: (x: ChatItem[]) => ChatItem[]) => setItemsState(f), []);

  const targetInfos: TargetInfo[] = useMemo(() => [browser.current.info(), ...connected.map((c) => new ConnectedTarget(c).info())], [connected]);
  const resolveTarget = useCallback(
    (id: string): ComputeTarget | null => {
      if (id === "browser") return browser.current;
      const row = connected.find((c) => c.target === id);
      return row ? new ConnectedTarget(row) : null;
    },
    [connected]
  );

  const latestResults = useMemo(() => {
    const out: Record<string, ResultEnvelope | undefined> = {};
    for (const it of items) if (it.role === "assistant" && it.kind === "tool" && it.state === "done" && it.result) out[it.tool === "plot.volcano" ? "plot.volcano" : it.tool] = it.result;
    return out;
  }, [items]);

  const onPin = (title: string, r: ResultEnvelope) => setPins((ps) => [...ps, { id: Math.random().toString(36).slice(2, 10), title, result: r, pinned_at: new Date().toISOString() }]);

  const doc: DocModel = {
    title: docTitle.trim() || (groups.length >= 2 ? `${groups[0].name} versus ${groups[1].name}` : "Cell analysis"),
    subtitle: `${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} · singlet.bio · data CC0`,
    pins,
  };
  const exportPdf = async () => {
    const t0 = performance.now();
    const bytes = documentPdf(doc, await documentFigures(doc));
    setPdfMs(Math.round(performance.now() - t0));
    download(new Blob([bytes as BlobPart], { type: "application/pdf" }), "singlet-analysis.pdf");
  };

  const panelClass = (t: typeof tab) => `${tab === t ? "flex" : "hidden"} lg:flex flex-col min-h-0`;

  return (
    <div className="flex min-h-screen flex-col bg-background lg:h-screen">
      <Navbar search={false} />
      <div className="border-b border-border px-4 py-2 lg:hidden">
        <div className="flex gap-1 text-[13px]" role="tablist">
          {(["cells", "chat", "doc"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} type="button" className={`rounded-md px-3 py-1 ${tab === t ? "bg-accent font-medium" : "text-muted-foreground"}`} onClick={() => setTab(t)}>
              {t === "cells" ? `Cells (${groups.length})` : t === "chat" ? "Chat" : `Document (${pins.length})`}
            </button>
          ))}
        </div>
      </div>
      {/* a flex row, not a grid: current Chrome spends seconds sizing these nested scrolling panels inside grid tracks */}
      <main className="flex flex-1 min-h-0 flex-col gap-4 px-4 py-4 lg:flex-row lg:px-6">
        <aside className={`${panelClass("cells")} overflow-auto lg:w-[300px] lg:flex-none lg:pr-2`}>
          <CellsPanel groups={groups} onAdd={add} onRemove={remove} onRename={rename} />
        </aside>

        <section className={`${panelClass("chat")} min-h-[60vh] lg:min-h-0 lg:min-w-0 lg:flex-1`} aria-label="Chat">
          <TargetBar browserInfo={targetInfos[0]} connected={connected} signedIn={signedIn} onRefresh={refreshTargets} />
          <ChatPanel groups={groups} items={items} setItems={setItems} targets={targetInfos} resolveTarget={resolveTarget} latestResults={latestResults} onPin={onPin} />
        </section>

        <aside className={`${panelClass("doc")} overflow-auto lg:w-[320px] lg:flex-none lg:pl-2`} aria-labelledby="doc-h">
          <h2 id="doc-h" className="mb-2" style={{ fontSize: 15, lineHeight: "22px" }}>
            Document
          </h2>
          <input className="mb-2 h-8 rounded-md border border-input bg-background px-2 text-[13px]" placeholder={doc.title} value={docTitle} onChange={(e) => setDocTitle(e.target.value)} aria-label="Document title" />
          {pins.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">Pin results to collect them here. They compile into a PDF with their figures, tables and methods.</p>
          ) : (
            <ol className="grid gap-2">
              {pins.map((p, i) => (
                <li key={p.id} className="rounded-md border border-border p-2 text-[12.5px]">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-muted-foreground">{i + 1}.</span>
                    <input className="min-w-0 flex-1 bg-transparent font-medium" value={p.title} onChange={(e) => setPins((ps) => ps.map((x) => (x.id === p.id ? { ...x, title: e.target.value } : x)))} aria-label={`Title of pinned result ${i + 1}`} />
                    <button type="button" aria-label="Unpin" className="text-muted-foreground hover:text-foreground" onClick={() => setPins((ps) => ps.filter((x) => x.id !== p.id))}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {p.result.plot_specs[0] && <PlotView spec={p.result.plot_specs[0]} artifacts={p.result.artifacts} toolbar={false} />}
                </li>
              ))}
            </ol>
          )}
          <div className="mt-3 grid gap-2">
            <button type="button" className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-50" disabled={!pins.length} onClick={exportPdf}>
              <FileDown className="h-4 w-4" /> Download PDF
            </button>
            <button type="button" className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border px-3 text-[13px] hover:bg-accent disabled:opacity-50" disabled={!pins.length} onClick={async () => download(latexBundle(doc, await documentFigures(doc)), "singlet-analysis-latex.zip")}>
              <FileCode2 className="h-4 w-4" /> LaTeX source
            </button>
            {pdfMs !== null && <p className="text-[11.5px] text-muted-foreground">Typeset in this browser in {pdfMs} ms.</p>}
            <p className="text-[11.5px] text-muted-foreground">The LaTeX source compiles with pdflatex or Tectonic on any machine with TeX.</p>
          </div>
        </aside>
      </main>
    </div>
  );
}

function TargetBar({ browserInfo, connected, signedIn, onRefresh }: { browserInfo: TargetInfo; connected: ConnectedTargetRow[]; signedIn: boolean | null; onRefresh: () => void }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
      <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5" title={`${browserInfo.cores ?? "?"} cores${browserInfo.mem_gb ? `, ${browserInfo.mem_gb} GB` : ""}`}>
        <MonitorSmartphone className="h-3.5 w-3.5" /> This browser · {browserInfo.cores ?? "?"} cores{browserInfo.mem_gb ? ` · ${browserInfo.mem_gb} GB` : ""}
      </span>
      {connected.map((c) => (
        <span key={c.target} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5" title={(c.env?.library?.tools ?? []).join(", ")}>
          <Cpu className="h-3.5 w-3.5" />
          <span className={`h-1.5 w-1.5 rounded-full ${c.connected ? "bg-primary" : "bg-muted-foreground"}`} aria-hidden />
          {c.label}
          {c.env ? ` · ${c.env.cores ?? "?"} cores · ${c.env.mem_gb ?? "?"} GB${c.env.gpus?.length ? ` · ${c.env.gpus.map((g) => `${g.count}× ${g.model}`).join(", ")}` : ""}${c.env.scheduler?.type ? ` · ${c.env.scheduler.type}` : ""}` : ""}
          {!c.connected && " (offline)"}
        </span>
      ))}
      <Link to="/analyze/connect" className="text-primary underline-offset-2 hover:underline">
        {signedIn === false ? "Sign in to connect a machine" : connected.length ? "Manage machines" : "Connect a machine"}
      </Link>
      {connected.length > 0 && (
        <button type="button" aria-label="Refresh machines" className="text-muted-foreground hover:text-foreground" onClick={onRefresh}>
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
