import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { bindingStageId, measuredRate, type Best, type Ceilings } from "@/lib/hpc-ceilings";

// Top-of-page charts of the HPC dashboard: end-to-end throughput against the best possible steady state, and the per-stage ceilings.
// Ceilings and targets are drawn dashed or hatched so they read as limits, never as measurements.

type Row = { x: number; [k: string]: number | null };
const M = 1e6;
const fmt = (v: number | null | undefined, d = 2) => (v == null ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));

function Hatch({ id }: { id: string }) {
  return (
    <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="6" stroke="var(--chart-muted)" strokeWidth="2" opacity="0.55" />
    </pattern>
  );
}

export function ThroughputChart({ data, best, updatedAt }: { data: Row[]; best: Best | null; updatedAt?: string }) {
  const rows = data.map((d) => ({ x: d.x, h1: d.pairs_per_s != null ? d.pairs_per_s / M : null, h24: d.pairs_24h != null ? d.pairs_24h / M : null }));
  const has = rows.some((r) => r.h1 != null || r.h24 != null);
  const ymax = Math.max(best?.high ?? 0, ...rows.map((r) => Math.max(r.h1 ?? 0, r.h24 ?? 0))) * 1.1 || 1;
  const span = rows.length > 1 ? rows[rows.length - 1].x - rows[0].x : 0;
  return (
    <section className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">End-to-end throughput against the best possible</h2>
        <span className="text-[11px] text-muted-foreground">M read pairs per second</span>
      </div>
      {has ? (
        <div className="mt-2 h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: -14 }}>
              <defs><Hatch id="hpc-hatch" /></defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="x" type="number" scale="time" domain={["dataMin", "dataMax"]} tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" tickCount={5}
                tickFormatter={(x: number) => { const d = new Date(x); return span > 2 * 86400000 ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }} />
              <YAxis tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" domain={[0, ymax]} width={44} tickFormatter={(v: number) => v.toFixed(1)} />
              <Tooltip contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} labelFormatter={(x: number) => new Date(x).toLocaleString()} formatter={(v: number) => `${fmt(v)} M/s`} />
              {best && <ReferenceArea y1={best.low} y2={best.high} fill="url(#hpc-hatch)" stroke="var(--chart-muted)" strokeDasharray="4 3" ifOverflow="extendDomain" />}
              {best && <ReferenceLine y={best.low} stroke="var(--chart-muted)" strokeDasharray="6 4" label={{ value: "best possible", position: "insideTopLeft", fontSize: 10, fill: "var(--muted-foreground)" }} />}
              <Line dataKey="h1" name="1 hour" stroke="var(--primary)" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line dataKey="h24" name="24 hours" stroke="var(--chart-violet)" strokeWidth={2} strokeDasharray="6 3" dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-muted-foreground">No throughput history yet.</p>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><svg width="16" height="6" aria-hidden><line x1="0" x2="16" y1="3" y2="3" stroke="var(--primary)" strokeWidth="2" /></svg>1-hour average</span>
        <span className="inline-flex items-center gap-1"><svg width="16" height="6" aria-hidden><line x1="0" x2="16" y1="3" y2="3" stroke="var(--chart-violet)" strokeWidth="2" strokeDasharray="6 3" /></svg>24-hour average</span>
        {best && (
          <span className="inline-flex items-center gap-1">
            <svg width="16" height="10" aria-hidden><rect width="16" height="10" fill="url(#hpc-hatch)" stroke="var(--chart-muted)" strokeDasharray="3 2" /><defs><Hatch id="hpc-hatch" /></defs></svg>
            best possible steady state, {fmt(best.low, 1)} to {fmt(best.high, 1)} M/s{updatedAt ? `, table from ${new Date(updatedAt).toLocaleString()}` : ""}
          </span>
        )}
      </div>
    </section>
  );
}

export function StageCeilings({ ceilings, best, stages, downloadGbps1h }: {
  ceilings: Ceilings | null; best: Best | null; stages: Record<string, { m1h?: number; m6h?: number }> | undefined; downloadGbps1h: number | null | undefined;
}) {
  if (!ceilings || !best) {
    return (
      <section className="rounded-lg border border-border p-3">
        <h2 className="text-base font-semibold text-foreground">Rate against ceiling, by stage</h2>
        <p className="mt-2 text-[13px] text-muted-foreground">No ceiling table yet. Put hpc-ceilings.json under state/ on Clipper; the next snapshot shows it.</p>
      </section>
    );
  }
  const bind = bindingStageId(ceilings, best);
  const max = Math.max(...ceilings.stages.map((s) => s.ceiling_max ?? s.ceiling), 0.001) * 1.05;
  const pos = (v: number) => `${Math.min(100, (100 * v) / max)}%`;
  return (
    <section className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">Rate against ceiling, by stage</h2>
        <span className="text-[11px] text-muted-foreground">M read pairs per second, last hour</span>
      </div>
      <ul className="mt-3 space-y-3">
        {ceilings.stages.map((s) => {
          const m = measuredRate(s, stages, downloadGbps1h);
          const isBind = s.id === bind;
          const pct = m != null ? (100 * m) / s.ceiling : null;
          return (
            <li key={s.id}>
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className={isBind ? "font-semibold text-foreground" : "text-foreground"}>
                  {s.label ?? s.id}
                  {isBind && <span className="ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide" style={{ background: "var(--warning-tint)", color: "var(--warning)" }}>binding</span>}
                </span>
                <span className="tabular-nums text-muted-foreground">{m != null ? `${fmt(m)} of ${fmt(s.ceiling, 1)}${pct != null ? ` (${Math.round(pct)}%)` : ""}` : `no measure, ceiling ${fmt(s.ceiling, 1)}`}</span>
              </div>
              <div className="relative mt-1 h-3 rounded-sm" style={{ background: "var(--muted)" }} role="img" aria-label={`${s.label ?? s.id}: ${m != null ? fmt(m) : "no measurement"} of a ${fmt(s.ceiling, 1)} ceiling`}>
                <svg className="absolute inset-0 h-full w-full" aria-hidden>
                  <defs><Hatch id={`hs-${s.id}`} /></defs>
                  <rect x="0" y="0" width={pos(s.ceiling_max ?? s.ceiling)} height="100%" fill={`url(#hs-${s.id})`} />
                </svg>
                {m != null && <div className="absolute left-0 top-0 h-full rounded-sm" style={{ width: pos(m), background: isBind ? "var(--chart-warning)" : "var(--primary)" }} />}
                <div className="absolute top-[-2px] h-[16px] border-l-2 border-dashed" style={{ left: pos(s.ceiling), borderColor: "var(--foreground)" }} title="ceiling" />
              </div>
              {s.note && <p className="mt-0.5 text-[11px] text-muted-foreground">{s.note}</p>}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] text-muted-foreground">
        Solid bar: measured. Dashed mark: ceiling. Hatched area: up to the ceiling at saturation, where one is given. Download is converted from Gbit/s with the table's reference point; the compute lanes work in parallel, so their ceilings add up.
      </p>
    </section>
  );
}
