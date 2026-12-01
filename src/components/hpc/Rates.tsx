import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Two views for the HPC dashboard: how each campaign's 24-hour rolling finish estimate has moved, and what each node type has
// delivered on completed samples (from per-sample completion records). Charts here never exceed half the page body on a wide
// screen; the page puts them in a two-column grid that stacks below 700 px.

export interface EtaHistory { campaigns: { id: number; label: string | null; in_scope: boolean }[]; points: { t: number; e: (number | null)[]; s: string }[] }
export interface RateCell { d: string; g: string; n: number; rs: number; rd: number; sh: number }
export interface Rates { n: number; cells: RateCell[]; tiers: string[] }

const SERIES = [
  { color: "var(--primary)", dash: undefined },
  { color: "var(--chart-violet)", dash: "6 3" },
  { color: "var(--chart-warning)", dash: "2 3" },
  { color: "var(--chart-danger)", dash: "10 3 2 3" },
  { color: "var(--chart-muted)", dash: "1 3" },
  { color: "var(--chart-info)", dash: "8 2 2 2" },
];
const DAY = 86_400_000;
const FREEZE = Date.UTC(2026, 11, 10, 12);
const SUBMIT = Date.UTC(2026, 11, 17, 12);
const dayLabel = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function EtaChart({ h }: { h: EtaHistory | undefined }) {
  const [all, setAll] = useState(false);
  const shown = useMemo(() => (h ? h.campaigns.map((c, i) => ({ c, i })).filter((x) => all || x.c.in_scope) : []), [h, all]);
  const rows = useMemo(
    () => (h ? h.points.map((p) => ({ x: p.t * 1000, ...Object.fromEntries(shown.map(({ i }) => ["c" + i, p.e[i] != null ? (p.e[i] as number) * 1000 : null])) })) : []),
    [h, shown],
  );
  if (!h || h.points.length < 2) {
    return <section className="rounded-lg border border-border p-3"><h2 className="text-base font-semibold text-foreground">Finish estimate over time</h2><p className="mt-2 text-[13px] text-muted-foreground">No estimate history yet.</p></section>;
  }
  const vals = rows.flatMap((r) => shown.map(({ i }) => r["c" + i] as number | null)).filter((v): v is number => v != null);
  const lo = Math.min(...vals, FREEZE) - DAY, hi = Math.min(Math.max(...vals, SUBMIT) + DAY, SUBMIT + 75 * DAY);   // far-out estimates run off the top instead of flattening the rest
  const span = rows[rows.length - 1].x - rows[0].x;
  return (
    <section className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">Finish estimate over time</h2>
        <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />out-of-scope campaigns too</label>
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">Each line: when a campaign would finish at the 24-hour pace, as estimated at each time on the horizontal axis.</p>
      <div className="mt-2 h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: -6 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="x" type="number" scale="time" domain={["dataMin", "dataMax"]} tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" tickCount={4}
              tickFormatter={(x: number) => (span > 2 * DAY ? dayLabel(x) : new Date(x).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))} />
            <YAxis type="number" allowDataOverflow domain={[lo, hi]} tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" width={48} tickCount={5} tickFormatter={dayLabel} />
            <Tooltip contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} labelFormatter={(x: number) => `Estimated ${new Date(x).toLocaleString()}`} formatter={(v: number) => dayLabel(v)} />
            <ReferenceLine y={FREEZE} stroke="var(--foreground)" strokeDasharray="5 4" label={{ value: "data freeze Dec 10", position: "insideBottomLeft", fontSize: 10, fill: "var(--muted-foreground)" }} />
            <ReferenceLine y={SUBMIT} stroke="var(--foreground)" strokeDasharray="2 3" label={{ value: "submission Dec 17", position: "insideTopLeft", fontSize: 10, fill: "var(--muted-foreground)" }} />
            {shown.map(({ c, i }) => (
              <Line key={c.id} dataKey={"c" + i} name={c.label ?? String(c.id)} stroke={SERIES[i % SERIES.length].color} strokeDasharray={SERIES[i % SERIES.length].dash} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
        {shown.map(({ c, i }) => (
          <span key={c.id} className="inline-flex items-center gap-1"><svg width="16" height="6" aria-hidden><line x1="0" x2="16" y1="3" y2="3" stroke={SERIES[i % SERIES.length].color} strokeWidth="2" strokeDasharray={SERIES[i % SERIES.length].dash} /></svg>{c.label ?? c.id}</span>
        ))}
      </div>
    </section>
  );
}

const DEVICE_LABEL: Record<string, string> = { h100: "H100 (per GPU)", v100s: "V100S (per GPU)", rtx8000: "RTX 8000 (per GPU)", bigmem: "Big-memory (per node)", cpu: "CPU (per node)" };
const DEVICE_SHORT: Record<string, string> = { h100: "H100", v100s: "V100S", rtx8000: "RTX 8000", bigmem: "Big-mem", cpu: "CPU" };
const DEVICES = ["h100", "v100s", "rtx8000", "bigmem", "cpu"];
const GROUP_LABEL: Record<string, string> = { all: "All", "chem:3p": "3′", "chem:5p": "5′", "chem:other": "Other chem." };
const groupLabel = (g: string) => GROUP_LABEL[g] ?? (g.startsWith("tier:") ? g.slice(5).replace("-", "–").replace(">=", "≥") : g);
type Metric = "rd" | "sh" | "rs";
const METRICS: { id: Metric; label: string; unit: string }[] = [
  { id: "rd", label: "Pairs/s per device", unit: "M pairs/s" },
  { id: "sh", label: "Samples/h per device", unit: "samples/h" },
  { id: "rs", label: "Pairs/s per sample", unit: "M pairs/s" },
];
const nf = (v: number, d = 2) => v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });

export function NodeRates({ r }: { r: Rates | undefined }) {
  const [metric, setMetric] = useState<Metric>("rd");
  const m = METRICS.find((x) => x.id === metric)!;
  const cell = useMemo(() => {
    const map = new Map<string, RateCell>();
    for (const c of r?.cells ?? []) map.set(`${c.d}|${c.g}`, c);
    return map;
  }, [r]);
  if (!r || r.cells.length === 0) {
    return <section className="rounded-lg border border-border p-3"><h2 className="text-base font-semibold text-foreground">Rate by node type</h2><p className="mt-2 text-[13px] text-muted-foreground">No completed-sample records yet.</p></section>;
  }
  const tiers = r.tiers.map((t) => "tier:" + t);
  const groups = ["all", ...tiers, "chem:3p", "chem:5p", "chem:other"].filter((g) => r.cells.some((c) => c.g === g));
  const devices = DEVICES.filter((d) => r.cells.some((c) => c.d === d));
  const barData = ["all", ...tiers].filter((g) => groups.includes(g)).map((g) => ({ g: groupLabel(g), ...Object.fromEntries(devices.map((d) => [d, cell.get(`${d}|${g}`)?.[metric] ?? null])) }));
  return (
    <>
      <section className="rounded-lg border border-border p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">Rate by node type and sample depth</h2>
          <select aria-label="Metric" className="rounded border border-border bg-background px-1.5 py-0.5 text-[12px] text-foreground" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
            {METRICS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Median over {r.n.toLocaleString()} completed samples, {m.unit}. Depth tiers are read pairs per sample.</p>
        <div className="mt-2 h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData} margin={{ top: 6, right: 8, bottom: 0, left: -8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="g" tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" />
              <YAxis tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" width={40} />
              <Tooltip contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} formatter={(v: number) => nf(v)} />
              {devices.map((d, i) => <Bar key={d} dataKey={d} name={DEVICE_SHORT[d]} fill={SERIES[i % SERIES.length].color} isAnimationActive={false} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
          {devices.map((d, i) => <span key={d} className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[i % SERIES.length].color }} />{DEVICE_SHORT[d]}</span>)}
        </div>
      </section>
      <section className="rounded-lg border border-border p-3 min-[700px]:col-span-2">
        <h3 className="text-sm font-semibold text-foreground">{m.label}, by sample type</h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="p-1.5 font-medium">Node type</th>
                {groups.map((g) => <th key={g} className="p-1.5 text-right font-medium">{groupLabel(g)}</th>)}
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d} className="border-t border-border align-top">
                  <td className="p-1.5 text-foreground">{DEVICE_LABEL[d]}</td>
                  {groups.map((g) => {
                    const c = cell.get(`${d}|${g}`), ref = cell.get(`h100|${g}`);
                    if (!c) return <td key={g} className="p-1.5 text-right text-muted-foreground">–</td>;
                    const rel = ref && ref[metric] ? c[metric] / ref[metric] : null;
                    return (
                      <td key={g} className="p-1.5 text-right tabular-nums">
                        <div className="text-foreground">{nf(c[metric], metric === "sh" ? 1 : 2)}</div>
                        <div className="text-[10.5px] text-muted-foreground">n {c.n.toLocaleString()}{rel != null && d !== "h100" ? `, ×${nf(rel)} H100` : ""}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          From each finished sample's record (device, wall time, read pairs). A device runs several samples at once, so the per-device figures scale a sample's rate by the samples in flight per GPU (per node on CPU types): estimates of what one GPU or node delivers. "×H100" divides by the H100 figure for the same sample type.
        </p>
      </section>
    </>
  );
}
