import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Campus network health on the HPC dashboard, as our own downloads see it. The Clipper collector reads the adaptive download
// controller's files (singlet-agents hpc/clipper/dashboard/campus_net.py; the controller is hpc/clipper/campaign/netctl.py) and
// posts them as the snapshot's `campus_net` block. Nothing measures the whole campus: the two signs, delay over the lowest
// connect time seen and out-of-order (resent) inbound packets, describe the path our downloads use.

type N = number | null | undefined;
export interface NetWindow {
  ticks: number; covered_s?: N; delay_p50_ms?: N; delay_p95_ms?: N; noise_p50_ms?: N; loss_p50_pct?: N; loss_p95_pct?: N; loss_base_pct?: N;
  busy_pct?: N; paused_pct?: N; lost_probe_pct?: N; gbit_mean?: N; allow_gbit_mean?: N; cuts?: N;
}
export interface NetHour { t: string; gbit?: N; allow_gbit?: N; delay_p50_ms?: N; delay_p95_ms?: N; loss_p95_pct?: N; busy_pct?: N; paused_pct?: N; cuts?: N; covered_s?: N }
export interface CampusNet {
  present: boolean;
  error?: string;
  mode?: string | null; state?: string | null; reason?: string; allow_gbit?: N; conns?: N; age_s?: N; kill_switch?: string | null;
  health?: "clear" | "busy" | "congested" | "unknown"; health_reason?: string; target_ms?: N;
  now?: NetWindow; day?: NetWindow; by_hour?: NetHour[]; cuts?: { t: string; state: string; to_gbit: number; reason: string }[];
}

export const NET_HEALTH: Record<string, { color: string; label: string }> = {
  clear: { color: "var(--primary)", label: "Clear" },
  busy: { color: "var(--chart-warning)", label: "Busy" },
  congested: { color: "var(--chart-danger)", label: "Congested" },
  unknown: { color: "var(--chart-muted)", label: "Not measured" },
};
const MODE_NOTE: Record<string, string> = {
  static: "Static mode: fixed share, no measurements.",
  shadow: "Shadow mode: measuring and logging only; rates stay at the fixed share. The allowance is what the controller would set.",
  adaptive: "Adaptive mode: the controller sets the download rate from these signs.",
};

const fmt = (v: N, d = 0) => (v == null ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "warn" | "bad" }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : tone === "warn" ? "text-[var(--warning)]" : "text-foreground"}`}>{value}</div>
      {note && <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{note}</div>}
    </div>
  );
}

const LINES = [
  { color: "var(--chart-danger)", dash: undefined },
  { color: "var(--chart-warning)", dash: "6 3" },
  { color: "var(--primary)", dash: undefined },
  { color: "var(--chart-violet)", dash: "6 3" },
];

function HourChart({ title, unit, rows, lines, offset = 0 }: { title: string; unit: string; rows: Record<string, number | null>[]; lines: { key: string; name: string }[]; offset?: number }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <span className="text-[11px] text-muted-foreground">{unit}</span>
      </div>
      <div className="mt-2 h-40 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 4, right: 6, bottom: 0, left: -18 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="x" type="number" scale="time" domain={["dataMin", "dataMax"]} tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" tickCount={5}
              tickFormatter={(x: number) => new Date(x).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} />
            <YAxis tick={{ fontSize: 10 }} stroke="var(--muted-foreground)" domain={[0, "auto"]} width={44} allowDecimals />
            <Tooltip contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} labelFormatter={(x: number) => `Hour from ${new Date(x).toLocaleString()}`} formatter={(v: number) => fmt(v, 2)} />
            {lines.map((l, i) => (
              <Line key={l.key} dataKey={l.key} name={l.name} stroke={LINES[(i + offset) % LINES.length].color} strokeDasharray={LINES[(i + offset) % LINES.length].dash} strokeWidth={2} dot={rows.length < 3} isAnimationActive={false} connectNulls={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
        {lines.map((l, i) => (
          <span key={l.key} className="inline-flex items-center gap-1">
            <svg width="16" height="6" aria-hidden><line x1="0" x2="16" y1="3" y2="3" stroke={LINES[(i + offset) % LINES.length].color} strokeWidth="2" strokeDasharray={LINES[(i + offset) % LINES.length].dash} /></svg>
            {l.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The campus network section: a health line, the signs over the last 30 minutes and 24 hours, by-hour charts and recent cuts. */
export function CampusNetSection({ cn }: { cn: CampusNet | undefined }) {
  const rows = useMemo(
    () => (cn?.by_hour ?? []).map((h) => ({ x: Date.parse(h.t), delay: h.delay_p95_ms ?? null, busy: h.busy_pct ?? null, gbit: h.gbit ?? null, allow: h.allow_gbit ?? null, loss: h.loss_p95_pct ?? null })),
    [cn],
  );
  if (!cn) return null;
  const health = cn.health ?? "unknown";
  const hc = NET_HEALTH[health] ?? NET_HEALTH.unknown;
  const w = cn.now ?? { ticks: 0 }, d = cn.day ?? { ticks: 0 };
  const target = cn.target_ms ?? 5;
  const measured = cn.present && w.ticks > 0;
  const shadow = cn.mode === "shadow";
  return (
    <section aria-label="Campus network" className="space-y-3">
      <div>
        <h2 className="text-base font-semibold text-foreground">Campus network</h2>
        <p className="text-[12px] text-muted-foreground">As our own downloads see it: delay over the lowest connect time seen, and resent or out-of-order packets on our connections. No test traffic; nothing here loads the link.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-[13px]" style={{ borderColor: health === "clear" || health === "unknown" ? "var(--border)" : hc.color }} role={health === "congested" ? "alert" : "status"}>
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: hc.color }} aria-hidden />
        <span className="font-medium text-foreground">{hc.label}</span>
        <span className="text-muted-foreground">{cn.health_reason ?? (cn.error ? `collector error: ${cn.error}` : "")}</span>
        {cn.kill_switch === "stop" && <span className="ml-auto rounded bg-[var(--warning-tint)] px-2 py-0.5 text-[12px] font-medium text-[var(--warning)]">Kill switch: downloads stopped</span>}
      </div>
      {!measured ? (
        <p className="rounded-lg border border-border p-3 text-[13px] text-muted-foreground">
          {cn.present
            ? "The controller has not written a measurement in the last 30 minutes."
            : "Not measured yet: downloads run in static mode, so no controller is watching the link. Starting the campaign with NET_MODE=shadow measures and logs without changing any rate (singlet-agents hpc/clipper/campaign/ADAPTIVE-DOWNLOADS.md)."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label="Delay over floor" value={`${fmt(w.delay_p95_ms, 1)} ms`} note={`95th percentile, last 30 min; median ${fmt(w.delay_p50_ms, 1)} ms; target ${fmt(target)} ms`}
              tone={w.delay_p95_ms != null && w.delay_p95_ms > target ? "warn" : undefined} />
            <Tile label="Resent packets" value={w.loss_p95_pct != null ? `${fmt(w.loss_p95_pct, 3)}%` : "—"} note={`95th percentile of inbound segments out of order; usual ${w.loss_base_pct != null ? `${fmt(w.loss_base_pct, 3)}%` : "—"}`} />
            <Tile label="Time with a busy sign" value={`${fmt(w.busy_pct, 1)}%`} note={`last 30 min; ${fmt(d.busy_pct, 1)}% of the last 24 h`}
              tone={(w.busy_pct ?? 0) >= 20 ? "bad" : (w.busy_pct ?? 0) >= 2 ? "warn" : undefined} />
            <Tile label="Our download rate" value={`${fmt(w.gbit_mean, 2)} Gbit/s`} note={`last 30 min; ${fmt(d.gbit_mean, 2)} over 24 h`} />
            <Tile label={shadow ? "Would allow" : "Allowance"} value={`${fmt(cn.allow_gbit ?? w.allow_gbit_mean, 2)} Gbit/s`} note={`${cn.state ?? "—"}; ${fmt(w.allow_gbit_mean, 2)} mean over 30 min${cn.conns != null ? `; ${fmt(cn.conns)} connections` : ""}`} />
            <Tile label="Cuts and pauses" value={fmt(d.cuts)} note={`last 24 h; paused ${fmt(d.paused_pct, 1)}% of it`} tone={(d.paused_pct ?? 0) > 10 ? "warn" : undefined} />
          </div>
          <p className="text-[12px] text-muted-foreground">
            {MODE_NOTE[cn.mode ?? ""] ?? `Mode ${cn.mode ?? "unknown"}.`} {cn.age_s != null ? `Last decision ${fmt(cn.age_s)} s before the snapshot.` : ""} {cn.reason ? `Reason: ${cn.reason}.` : ""}
          </p>
          {rows.length > 0 && (
            <div className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2">
              <HourChart title="Signs of a busy link, by hour" unit="ms / % of the hour" rows={rows} lines={[{ key: "delay", name: "Delay over floor, 95th pct (ms)" }, { key: "busy", name: "Time with a busy sign (%)" }]} />
              <HourChart title="Our downloads, by hour" unit="Gbit/s" rows={rows} lines={[{ key: "gbit", name: "Download rate" }, { key: "allow", name: shadow ? "Would allow" : "Allowance" }]} offset={2} />
            </div>
          )}
          {cn.cuts && cn.cuts.length > 0 && (
            <details className="rounded-lg border border-border">
              <summary className="cursor-pointer p-3 text-sm font-semibold text-foreground">Recent cuts and pauses ({cn.cuts.length})</summary>
              <table className="w-full border-t border-border text-[13px]">
                <thead><tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground"><th className="p-2 font-medium">Time</th><th className="p-2 font-medium">Action</th><th className="p-2 text-right font-medium">To Gbit/s</th><th className="p-2 font-medium">Cause</th></tr></thead>
                <tbody>{[...cn.cuts].reverse().map((c) => (
                  <tr key={c.t + c.reason} className="border-t border-border"><td className="p-2 tabular-nums">{new Date(c.t).toLocaleString()}</td><td className="p-2">{c.state}</td><td className="p-2 text-right tabular-nums">{fmt(c.to_gbit, 2)}</td><td className="p-2 font-mono text-[12px]">{c.reason}</td></tr>
                ))}</tbody>
              </table>
            </details>
          )}
        </>
      )}
    </section>
  );
}
