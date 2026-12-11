import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight, Download, Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePageMeta } from "@/hooks/usePageMeta";
import { cn } from "@/lib/utils";

// MCP tool calls for admins (GET /api/admin/mcp-calls, functions/_shared/mcp-calls.ts): one row per tools/call on /mcp and
// /mcp/public, linked to the account, kept for a year. Filters live in the URL so a filtered view can be linked.

type Row = Record<string, string | number | null>;
interface Summary {
  totals: Row | null;
  per_day?: Row[];
  per_tool?: Row[];
  top_users?: Row[];
  per_client?: Row[];
  repeat?: Row | null;
  sequences?: Row[];
}
interface Payload {
  total: number;
  limit: number;
  offset: number;
  rows: Row[];
  summary: Summary;
  generated_at: string;
}
type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ok"; data: Payload };

const RANGES = [
  { days: 1, label: "24 hours" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
];
const FILTER_KEYS = ["days", "user", "tool", "client", "ok", "endpoint", "q"] as const;
const PAGE = 100;

const n = (v: unknown) => Number(v ?? 0) || 0;
const fmt = (v: number) => Math.round(v).toLocaleString();
const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(part && part / whole < 0.01 ? 1 : 0)}%` : "–");
const ms = (v: unknown) => (v == null ? "–" : n(v) < 1000 ? `${Math.round(n(v))} ms` : `${(n(v) / 1000).toFixed(1)} s`);
const when = (v: unknown) => (v ? new Date(String(v)).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "–");
const who = (r: Row) => String(r.email || r.display_name || (String(r.subject ?? "").startsWith("anon:") ? "anonymous (public)" : r.subject) || "–");

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-foreground tabular-nums">{value}</div>
      {note && <div className="mt-1 text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

function Table({ title, head, rows, empty = "No calls in this range." }: { title: string; head: string[]; rows: ReactNode[][]; empty?: string }) {
  return (
    <section className="rounded-lg border border-border">
      <h2 className="px-4 pt-3 pb-2 text-sm font-semibold text-foreground">{title}</h2>
      {rows.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-t border-border text-left text-xs text-muted-foreground">
                {head.map((h, i) => (
                  <th key={h} className={cn("px-4 py-2 font-medium", i > 0 && "text-right")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-t border-border">
                  {r.map((c, i) => (
                    <td key={i} className={cn("px-4 py-1.5", i === 0 ? "font-mono text-xs text-foreground break-all" : "text-right tabular-nums text-muted-foreground")}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function prettyArgs(args: unknown): string {
  if (args == null || args === "") return "{}";
  try {
    return JSON.stringify(JSON.parse(String(args)), null, 2);
  } catch {
    return String(args); // cut at about 2 KB, so no longer JSON
  }
}

function CallLog({ rows, filterLink }: { rows: Row[]; filterLink: (k: string, v: string) => string }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setOpen((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  if (!rows.length) return <p className="px-4 pb-4 text-sm text-muted-foreground">No calls match these filters.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-t border-border text-left text-xs text-muted-foreground">
            <th className="px-4 py-2 font-medium">Time</th>
            <th className="px-4 py-2 font-medium">User</th>
            <th className="px-4 py-2 font-medium">Client</th>
            <th className="px-4 py-2 font-medium">Tool</th>
            <th className="px-4 py-2 font-medium">Arguments</th>
            <th className="px-4 py-2 font-medium text-right">OK</th>
            <th className="px-4 py-2 font-medium text-right">Time taken</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const id = n(r.id);
            const isOpen = open.has(id);
            const userKey = String(r.user_id || r.subject || "");
            return (
              <Fragment key={id}>
                <tr className="border-t border-border align-top">
                  <td className="px-4 py-1.5 whitespace-nowrap text-xs text-muted-foreground">
                    <button type="button" onClick={() => toggle(id)} className="inline-flex items-center gap-1 hover:text-foreground" aria-expanded={isOpen} aria-label="Show arguments">
                      {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      {when(r.at)}
                    </button>
                  </td>
                  <td className="px-4 py-1.5 text-xs break-all">
                    {userKey ? <Link to={filterLink("user", userKey)} className="text-primary hover:underline">{who(r)}</Link> : who(r)}
                    {r.endpoint === "public" && <span className="ml-1 text-muted-foreground">(public)</span>}
                  </td>
                  <td className="px-4 py-1.5 text-xs text-muted-foreground">{r.client || "–"}</td>
                  <td className="px-4 py-1.5 font-mono text-xs text-foreground">
                    <Link to={filterLink("tool", String(r.tool))} className="hover:underline">{r.tool}</Link>
                  </td>
                  <td className="px-4 py-1.5 font-mono text-xs text-muted-foreground max-w-[28rem] truncate" title={String(r.args ?? "")}>{String(r.args ?? "").slice(0, 120)}</td>
                  <td className={cn("px-4 py-1.5 text-right text-xs", n(r.ok) ? "text-muted-foreground" : "text-destructive")} title={r.error ? String(r.error) : undefined}>{n(r.ok) ? "yes" : "error"}</td>
                  <td className="px-4 py-1.5 text-right text-xs tabular-nums text-muted-foreground whitespace-nowrap">{ms(r.ms)}</td>
                </tr>
                {isOpen && (
                  <tr className="bg-muted/30">
                    <td colSpan={7} className="px-4 py-3">
                      <pre className="whitespace-pre-wrap break-all font-mono text-xs text-foreground">{prettyArgs(r.args)}</pre>
                      <div className="mt-2 text-xs text-muted-foreground space-x-3">
                        <span>{new Date(String(r.at)).toISOString()}</span>
                        <span>subject {r.subject}</span>
                        {r.result_bytes != null && <span>result {fmt(n(r.result_bytes))} bytes</span>}
                        {r.session && <span>session {r.session}</span>}
                        {r.error && <span className="text-destructive">{r.error}</span>}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Report({ generatedAt, summary, filterLink }: { generatedAt: string; summary: Summary; filterLink: (k: string, v: string) => string }) {
  const t = summary.totals ?? {};
  const calls = n(t.calls);
  const rep = summary.repeat ?? {};
  const series = (summary.per_day ?? []).map((r) => ({
    day: new Date(`${r.day}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }),
    ok: n(r.calls) - n(r.errors),
    errors: n(r.errors),
  }));
  const userCell = (r: Row) => <Link to={filterLink("user", String(r.user_id || r.subject))} className="text-primary hover:underline">{who(r)}</Link>;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <Tile label="Tool calls" value={fmt(calls)} note={n(t.public_calls) ? `${fmt(n(t.public_calls))} on /mcp/public` : undefined} />
        <Tile label="Accounts" value={fmt(n(t.users))} note={`${fmt(n(t.subjects))} callers with anonymous`} />
        <Tile label="Error rate" value={pct(n(t.errors), calls)} note={`${fmt(n(t.errors))} errors`} />
        <Tile label="Tools used" value={fmt(n(t.tools))} />
        <Tile label="Client apps" value={fmt(n(t.clients))} />
        <Tile label="Back on 2+ days" value={fmt(n(rep.two_plus_days))} note={`${pct(n(rep.two_plus_days), n(rep.subjects))} of callers; ${fmt(n(rep.five_plus_days))} on 5+ days`} />
      </div>

      <section className="rounded-lg border border-border p-4">
        <h2 className="mb-3 text-sm font-semibold text-foreground">Calls per day (UTC)</h2>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
              <Tooltip />
              <Bar dataKey="ok" name="Answered" stackId="c" fill="var(--primary)" isAnimationActive={false} />
              <Bar dataKey="errors" name="Errors" stackId="c" fill="var(--chart-danger)" isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Table
          title="Tools"
          head={["Tool", "Calls", "Callers", "Errors", "Median time"]}
          rows={(summary.per_tool ?? []).map((r) => [
            <Link key="t" to={filterLink("tool", String(r.tool))} className="hover:underline">{r.tool}</Link>,
            fmt(n(r.calls)),
            fmt(n(r.subjects)),
            pct(n(r.errors), n(r.calls)),
            ms(r.p50_ms),
          ])}
        />
        <Table
          title="Client apps"
          head={["Client", "Calls", "Callers", "Errors"]}
          rows={(summary.per_client ?? []).map((r) => [
            r.client ? <Link key="c" to={filterLink("client", String(r.client))} className="hover:underline">{r.client}</Link> : "Unknown",
            fmt(n(r.calls)),
            fmt(n(r.subjects)),
            pct(n(r.errors), n(r.calls)),
          ])}
        />
      </div>
      <Table
        title="Top users"
        head={["User", "Calls", "Tools", "Days active", "First seen", "Last seen"]}
        rows={(summary.top_users ?? []).map((r) => [userCell(r), fmt(n(r.calls)), fmt(n(r.tools)), fmt(n(r.days_active)), when(r.first_at), when(r.last_at)])}
      />
      <Table
        title="Common next steps (one tool, then the next by the same caller within 30 minutes)"
        head={["From → to", "Times", "Callers"]}
        rows={(summary.sequences ?? []).map((r) => [`${r.from_tool} → ${r.to_tool}`, fmt(n(r.n)), fmt(n(r.subjects))])}
        empty="No repeated calls in this range."
      />
      <p className="text-xs text-muted-foreground">Generated {new Date(generatedAt).toLocaleString()}.</p>
    </div>
  );
}

const AdminMcp = () => {
  usePageMeta({ title: "MCP tool calls", path: "/admin/mcp", noindex: true });
  const { user, loading, openSignIn } = useAuth();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState({ qs: "", offset: 0 });
  const [state, setState] = useState<State>({ kind: "loading" });
  const [summary, setSummary] = useState<{ summary: Summary; at: string } | null>(null);
  const days = Number(params.get("days") ?? 7) || 7;

  const filterQs = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    if (!q.has("days")) q.set("days", "7");
    return q.toString();
  }, [params]);

  const filterLink = (k: string, v: string) => {
    const q = new URLSearchParams(filterQs);
    q.set(k, v);
    return `/admin/mcp?${q}`;
  };
  const setFilter = (k: string, v: string) => {
    const q = new URLSearchParams(params);
    if (v) q.set(k, v);
    else q.delete(k);
    setParams(q);
  };

  // A new filter starts at the first page and reloads the summary; paging keeps it.
  const offset = page.qs === filterQs ? page.offset : 0;
  const setOffset = (o: number) => setPage({ qs: filterQs, offset: o });

  useEffect(() => {
    if (loading || !user) return;
    const ctrl = new AbortController();
    setState({ kind: "loading" });
    const paging = offset > 0;
    fetch(`/api/admin/mcp-calls?${filterQs}&limit=${PAGE}&offset=${offset}${paging ? "&summary=0" : ""}`, { credentials: "same-origin", signal: ctrl.signal })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as Payload & { message?: string };
        if (ctrl.signal.aborted) return;
        if (!res.ok) setState({ kind: "error", message: body.message ?? `Request failed (${res.status}).` });
        else {
          setState({ kind: "ok", data: body });
          if (!paging) setSummary({ summary: body.summary, at: body.generated_at });
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ kind: "error", message: "Could not reach the server." });
      });
    return () => ctrl.abort();
  }, [filterQs, offset, user, loading]);

  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const q = new URLSearchParams(params);
    for (const k of ["user", "q"]) {
      const v = String(form.get(k) ?? "").trim();
      if (v) q.set(k, v);
      else q.delete(k);
    }
    setParams(q);
  };

  const tools = (summary?.summary.per_tool ?? []).map((r) => String(r.tool));
  const clients = (summary?.summary.per_client ?? []).map((r) => String(r.client)).filter(Boolean);
  const active = FILTER_KEYS.filter((k) => k !== "days" && params.get(k));

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <section className="py-10 px-6">
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <div>
              <h1 className="font-display text-3xl font-bold text-foreground tracking-tightest">MCP tool calls</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Every tools/call on /mcp and /mcp/public, linked to the account. Kept for a year. <Link to="/admin/analytics" className="text-primary hover:underline">Site analytics</Link>
              </p>
            </div>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Time range">
              {RANGES.map((r) => (
                <button key={r.days} type="button" onClick={() => setFilter("days", String(r.days))} className={cn("btn-sm", days === r.days ? "btn-primary" : "btn-secondary")}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? null : !user ? (
            <div className="rounded-lg border border-border p-6">
              <p className="text-sm text-muted-foreground">Sign in with an admin account to see MCP tool calls.</p>
              <button type="button" className="btn-primary mt-4" onClick={() => openSignIn()}>Sign in</button>
            </div>
          ) : (
            <>
              <form onSubmit={onSearch} className="mb-6 flex flex-wrap items-end gap-3 text-sm" key={filterQs}>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">User (email, name or id)</span>
                  <input name="user" defaultValue={params.get("user") ?? ""} className="h-9 rounded-md border border-border bg-background px-2" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Text in arguments</span>
                  <input name="q" defaultValue={params.get("q") ?? ""} placeholder="GSE138867" className="h-9 rounded-md border border-border bg-background px-2" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Tool</span>
                  <select value={params.get("tool") ?? ""} onChange={(e) => setFilter("tool", e.target.value)} className="h-9 rounded-md border border-border bg-background px-2">
                    <option value="">All tools</option>
                    {[...new Set([...tools, params.get("tool") ?? ""])].filter(Boolean).map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Client</span>
                  <select value={params.get("client") ?? ""} onChange={(e) => setFilter("client", e.target.value)} className="h-9 rounded-md border border-border bg-background px-2">
                    <option value="">All clients</option>
                    {[...new Set([...clients, params.get("client") ?? ""])].filter(Boolean).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Endpoint</span>
                  <select value={params.get("endpoint") ?? ""} onChange={(e) => setFilter("endpoint", e.target.value)} className="h-9 rounded-md border border-border bg-background px-2">
                    <option value="">Both</option>
                    <option value="mcp">/mcp (accounts)</option>
                    <option value="public">/mcp/public</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 h-9">
                  <input type="checkbox" checked={params.get("ok") === "0"} onChange={(e) => setFilter("ok", e.target.checked ? "0" : "")} />
                  <span>Errors only</span>
                </label>
                <button type="submit" className="btn-sm btn-primary h-9">Apply</button>
                {active.length > 0 && (
                  <button type="button" className="btn-sm btn-secondary h-9" onClick={() => setParams(new URLSearchParams({ days: String(days) }))}>Clear filters</button>
                )}
                <a href={`/api/admin/mcp-calls?${filterQs}&format=csv`} className="btn-sm btn-secondary h-9 inline-flex items-center gap-1.5 ml-auto" download>
                  <Download className="h-3.5 w-3.5" /> CSV
                </a>
              </form>

              {state.kind === "error" ? (
                <div className="rounded-lg border border-border p-6 text-sm text-muted-foreground">{state.message}</div>
              ) : state.kind === "loading" && !summary ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              ) : (
                <div className="space-y-6">
                  {summary && <Report generatedAt={summary.at} summary={summary.summary} filterLink={filterLink} />}
                  <section className="rounded-lg border border-border">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
                      <h2 className="text-sm font-semibold text-foreground">Call log</h2>
                      {state.kind === "ok" && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span>
                            {state.data.total ? `${fmt(offset + 1)}–${fmt(Math.min(offset + state.data.rows.length, state.data.total))} of ${fmt(state.data.total)}` : "0 calls"}
                          </span>
                          <button type="button" className="btn-sm btn-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Newer</button>
                          <button type="button" className="btn-sm btn-secondary" disabled={offset + PAGE >= state.data.total} onClick={() => setOffset(offset + PAGE)}>Older</button>
                        </div>
                      )}
                    </div>
                    {state.kind === "loading" ? (
                      <div className="flex items-center gap-2 px-4 pb-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
                    ) : (
                      <CallLog rows={state.data.rows} filterLink={filterLink} />
                    )}
                  </section>
                </div>
              )}
            </>
          )}
        </div>
      </section>
      <Footer />
    </div>
  );
};

export default AdminMcp;
