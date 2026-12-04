/**
 * Chat with the cells. Each message is routed to one library tool (POST /api/workspace/chat); the reply shows the tool, its
 * params, where it would run and about how long it takes, and runs it on request. Requests no tool covers are answered plainly.
 */
import { useEffect, useRef, useState } from "react";
import { Cpu, Loader2, MonitorSmartphone, Pin, Play, Send, ThumbsDown, ThumbsUp } from "lucide-react";
import { place, toolById, type Params, type Placement, type TargetInfo } from "../../../functions/_shared/workspace/tools";
import type { Group } from "@/lib/groups";
import { PlotView } from "@/lib/workspace/plot-adapter";
import type { ComputeTarget } from "@/lib/workspace/targets";
import type { JobSpec, Progress, ResultEnvelope } from "@/lib/workspace/types";

export type ChatItem =
  | { id: string; role: "user"; text: string }
  | { id: string; role: "assistant"; text: string; kind: "help" | "unsupported" | "error" }
  | { id: string; role: "assistant"; kind: "tool"; tool: string; params: Params; source: string; state: "planned" | "running" | "done" | "failed"; progress?: Progress; result?: ResultEnvelope; error?: string; targetId?: string; vote?: 1 | -1; pinned?: boolean };

const uid = () => Math.random().toString(36).slice(2, 10);

const fmtSeconds = (s: number | null) => (s === null ? "unknown time" : s < 60 ? `about ${Math.max(1, Math.round(s))} s` : `about ${Math.round(s / 60)} min`);

/** Cells a job reads, for placing it: the groups' matches capped by the tool's own per-group cap. */
function jobCells(tool: string, params: Params, groups: Group[]): number {
  if (tool === "de.pseudobulk") return groups.slice(0, 2).reduce((n, g) => n + Math.min(g.cells || 0, Number(params.max_cells_per_group) || 1500), 0);
  if (tool === "cells.summary") return Math.min(groups[0]?.cells ?? 0, 3000);
  return 0;
}

export function ChatPanel({
  groups,
  items,
  setItems,
  targets,
  resolveTarget,
  latestResults,
  onPin,
}: {
  groups: Group[];
  items: ChatItem[];
  setItems: (f: (x: ChatItem[]) => ChatItem[]) => void;
  targets: TargetInfo[];
  resolveTarget: (id: string) => ComputeTarget | null;
  latestResults: Record<string, ResultEnvelope | undefined>;
  onPin: (title: string, r: ResultEnvelope) => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const aborts = useRef(new Map<string, AbortController>());
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [items.length]);

  const patch = (id: string, p: Partial<Extract<ChatItem, { kind: "tool" }>>) => setItems((xs) => xs.map((x) => (x.id === id && x.role === "assistant" && x.kind === "tool" ? { ...x, ...p } : x)));

  const send = async (msg: string) => {
    const m = msg.trim();
    if (!m || sending) return;
    setText("");
    setSending(true);
    setItems((xs) => [...xs, { id: uid(), role: "user", text: m }]);
    try {
      const r = await fetch("/api/workspace/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ message: m, groups: groups.map((g) => g.name), results: Object.keys(latestResults).filter((k) => latestResults[k]) }),
      });
      const j = (await r.json().catch(() => ({}))) as { kind?: string; tool?: string; params?: Params; source?: string; message?: string };
      if (j.kind === "tool" && j.tool) setItems((xs) => [...xs, { id: uid(), role: "assistant", kind: "tool", tool: j.tool!, params: j.params ?? {}, source: j.source ?? "rules", state: "planned" }]);
      else setItems((xs) => [...xs, { id: uid(), role: "assistant", kind: j.kind === "unsupported" ? "unsupported" : j.kind === "help" ? "help" : "error", text: j.message ?? "No answer came back." }]);
    } catch {
      setItems((xs) => [...xs, { id: uid(), role: "assistant", kind: "error", text: "The workspace could not be reached." }]);
    } finally {
      setSending(false);
    }
  };

  const run = async (item: Extract<ChatItem, { kind: "tool" }>, placement: Placement) => {
    const tool = toolById(item.tool)!;
    const target = placement.target?.id ? resolveTarget(placement.target.id) : null;
    if (!target) return;
    const ac = new AbortController();
    aborts.current.set(item.id, ac);
    patch(item.id, { state: "running", progress: { stage: "Starting" }, targetId: placement.target!.id, error: undefined });
    const job: JobSpec = {
      job: `j_${uid()}${uid()}`,
      tool: tool.id,
      tool_version: tool.version,
      params: item.params,
      inputs: tool.inputs.kind === "table" ? { table: { type: "table", from: tool.inputs.table_from! } } : { groups: { type: "group_set", groups: groups.map((g) => ({ name: g.name, where: g.where })) } },
      data_release: "current",
      resources: { hint: "auto" },
      cache_key: "",
    };
    try {
      const result = await target.run(job, (p) => patch(item.id, { progress: p }), { results: latestResults, signal: ac.signal });
      patch(item.id, { state: "done", result });
    } catch (e) {
      patch(item.id, { state: "failed", error: (e as Error).message });
    } finally {
      aborts.current.delete(item.id);
    }
  };

  const vote = async (item: Extract<ChatItem, { kind: "tool" }>, v: 1 | -1) => {
    patch(item.id, { vote: v });
    const spec = item.result?.plot_specs[0];
    if (!spec) return;
    await fetch("/api/workspace/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ vote: v, tool: item.tool, template: spec.template, spec, name: spec.title, context: { params: item.params, groups: groups.map((g) => g.name) } }),
    }).catch(() => undefined);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 min-h-0 overflow-auto pr-1">
        {items.length === 0 && (
          <div className="rounded-md border border-dashed border-border p-4 text-[13px] text-muted-foreground">
            <p className="mb-2">Ask for an analysis of your groups. Each request runs one tool from the library, in this browser or on a machine you connect.</p>
            <div className="flex flex-wrap gap-1.5">
              {["Differential expression between my groups", "Cell type composition of each group", "Volcano with padj 0.01 and log2fc 0.5", "Make a UMAP"].map((s) => (
                <button key={s} type="button" className="rounded-full border border-border px-2.5 py-1 text-[12px] hover:bg-accent" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <ul className="grid gap-3">
          {items.map((it) =>
            it.role === "user" ? (
              <li key={it.id} className="ml-8 self-end rounded-lg bg-accent px-3 py-2 text-[13.5px]">
                {it.text}
              </li>
            ) : it.kind !== "tool" ? (
              <li key={it.id} className={`mr-8 whitespace-pre-line rounded-lg border px-3 py-2 text-[13.5px] ${it.kind === "unsupported" ? "border-[color:var(--warning-border,var(--line))]" : "border-border"}`}>
                {it.text}
              </li>
            ) : (
              <ToolCard key={it.id} item={it} groups={groups} targets={targets} onRun={run} onStop={() => aborts.current.get(it.id)?.abort()} onVote={vote} onPin={(r) => { patch(it.id, { pinned: true }); onPin(r.plot_specs[0]?.title ?? toolById(it.tool)!.title, r); }} />
            )
          )}
        </ul>
        <div ref={end} />
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <input className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-[14px]" placeholder={groups.length >= 2 ? "Ask about your groups" : "Save groups first, then ask"} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" />
        <button type="submit" className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-50" disabled={sending || !text.trim()}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
        </button>
      </form>
    </div>
  );
}

function ToolCard({
  item,
  groups,
  targets,
  onRun,
  onStop,
  onVote,
  onPin,
}: {
  item: Extract<ChatItem, { kind: "tool" }>;
  groups: Group[];
  targets: TargetInfo[];
  onRun: (item: Extract<ChatItem, { kind: "tool" }>, p: Placement) => void;
  onStop: () => void;
  onVote: (item: Extract<ChatItem, { kind: "tool" }>, v: 1 | -1) => void;
  onPin: (r: ResultEnvelope) => void;
}) {
  const tool = toolById(item.tool)!;
  const [prefer, setPrefer] = useState<string>("auto");
  const cells = jobCells(item.tool, item.params, groups);
  const chosen = prefer === "auto" ? null : targets.find((t) => t.id === prefer) ?? null;
  const placement = chosen ? place(tool, cells, [chosen], chosen.kind) : place(tool, cells, targets);
  const needGroups = tool.inputs.kind === "group_set" ? tool.inputs.min_groups ?? 1 : tool.inputs.kind === "cells" ? 1 : 0;
  const missing = groups.length < needGroups;
  const r = item.result;
  return (
    <li className="mr-2 rounded-lg border border-border px-3 py-2.5 text-[13.5px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{tool.title}</span>
        <span className="text-[11.5px] text-muted-foreground">
          {tool.id} {tool.version} · chosen by {item.source === "rules" ? "keywords" : "the model"}
        </span>
      </div>
      <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground">
        {Object.entries(item.params).map(([k, v]) => (
          <span key={k}>
            {k.replace(/_/g, " ")} <span className="text-foreground">{Array.isArray(v) ? v.join(", ") || "none" : String(v)}</span>
          </span>
        ))}
      </dl>
      {item.state === "planned" && (
        <div className="mt-2 grid gap-2">
          {missing ? (
            <p className="text-[12.5px] text-muted-foreground">This needs {needGroups} saved group{needGroups === 1 ? "" : "s"}; save them on the left, then run.</p>
          ) : (
            <>
              <p className="flex items-center gap-1.5 text-[12.5px]">
                {placement.target?.kind === "connected" ? <Cpu className="h-3.5 w-3.5" /> : <MonitorSmartphone className="h-3.5 w-3.5" />}
                {placement.runs ? `${placement.why} ${cells ? `${cells.toLocaleString("en-US")} cells, ` : ""}${fmtSeconds(placement.seconds)}.` : placement.why}
              </p>
              {placement.advice && (
                <ul className="list-disc pl-5 text-[12.5px] text-muted-foreground">
                  {placement.advice.options.map((o) => (
                    <li key={o}>{o.replace(/^./, (c) => c.toUpperCase())}.</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <select className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]" value={prefer} onChange={(e) => setPrefer(e.target.value)} aria-label="Where to run">
                  <option value="auto">Run where it fits</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id} disabled={!t.connected}>
                      {t.label}
                      {t.kind === "connected" && !t.connected ? " (offline)" : ""}
                    </option>
                  ))}
                </select>
                <button type="button" className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-[12.5px] text-primary-foreground disabled:opacity-50" disabled={!placement.runs} onClick={() => onRun(item, placement)}>
                  <Play className="h-3.5 w-3.5" /> Run
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {item.state === "running" && (
        <div className="mt-2 flex items-center gap-2 text-[12.5px] text-muted-foreground" aria-live="polite">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span className="flex-1">{item.progress?.stage ?? "Working"}</span>
          <div className="h-1.5 w-24 overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((item.progress?.fraction ?? 0.1) * 100)}%` }} />
          </div>
          <button type="button" className="text-[12px] underline" onClick={onStop}>
            Stop
          </button>
        </div>
      )}
      {item.state === "failed" && <p className="mt-2 text-[12.5px] text-destructive">{item.error}</p>}
      {item.state === "done" && r && (
        <div className="mt-2 grid gap-2">
          <p>{r.done}</p>
          {r.learned.length > 0 && (
            <ul className="list-disc pl-5 text-[13px]">
              {r.learned.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          {r.plot_specs.map((s, i) => (
            <PlotView key={i} spec={s} artifacts={r.artifacts} className="rounded-md border border-border bg-background p-1" />
          ))}
          {r.caveats.length > 0 && <p className="text-[12px] text-muted-foreground">{r.caveats.join(" ")}</p>}
          <details className="text-[12.5px]">
            <summary className="cursor-pointer text-muted-foreground">Methods</summary>
            <p className="mt-1">{r.methods}</p>
            <p className="mt-1 text-muted-foreground">
              Ran on {r.provenance.target.label} in {r.provenance.wall_seconds} s · data release {r.provenance.data_release}
            </p>
          </details>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Good plot: save as a template" title="Good plot: save as a template" className={`rounded p-1 hover:bg-accent ${item.vote === 1 ? "text-primary" : "text-muted-foreground"}`} onClick={() => onVote(item, 1)}>
              <ThumbsUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label="Poor plot" title="Poor plot" className={`rounded p-1 hover:bg-accent ${item.vote === -1 ? "text-destructive" : "text-muted-foreground"}`} onClick={() => onVote(item, -1)}>
              <ThumbsDown className="h-4 w-4" />
            </button>
            {item.vote === 1 && <span className="text-[11.5px] text-muted-foreground">Saved to your templates</span>}
            <button type="button" className="ml-auto inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[12px] hover:bg-accent disabled:opacity-60" disabled={item.pinned} onClick={() => onPin(r)}>
              <Pin className="h-3.5 w-3.5" /> {item.pinned ? "Pinned" : "Pin"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
