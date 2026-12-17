import type { ReactNode } from "react";

// Operations panel of the HPC dashboard: the download controller, shipping against need, review and pooled-donor holds, the
// non-host repack, and the CI runner. Anvil's burn and floor are shown in the Anvil section. Collector: hpc/clipper/dashboard/ops_extra.py.

type N = number | null | undefined;
export interface Ops {
  net_ship?: {
    present?: boolean;
    download?: { net_mode?: string | null; state?: string | null; conns?: N; gbit_s?: N; kill_switch?: string | null; reason?: string; age_s?: N; mbit_s_15m?: N; target_mbit_s?: N; paused_staging_cap?: boolean | null };
    shipper?: { backlog?: N; need_per_h?: N; running_remaining?: N; jobs?: N; rate_1h?: N; rate_6h?: N; rate_24h?: N };
    review?: { review?: N; review_auto?: N; held_mux?: N; awaiting_ship?: N; failed_final?: N };
  };
  pooled?: { present?: boolean; listed?: number; released?: number; held?: number };
  repack?: { present?: boolean; samples?: number; studies?: number; old_kept?: number; errors?: number; at?: number | null };
  anvil?: { burn_per_day?: N; floor_su?: N; floor_date?: string; balance_age_h?: N; shiphold?: N };
  ci?: { present?: boolean; jobs?: { cores: number; state: string; elapsed: string }[]; last_log_age_h?: N };
}

const fmt = (v: N, d = 0) => (v == null ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));

function Card({ title, children, tone }: { title: string; children: ReactNode; tone?: "warn" | "bad" }) {
  return (
    <div className="rounded-lg border border-border p-3" style={tone ? { borderColor: tone === "bad" ? "var(--chart-danger)" : "var(--chart-warning)" } : undefined}>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <div className="mt-1.5 space-y-1 text-[13px] text-muted-foreground">{children}</div>
    </div>
  );
}
const Big = ({ children }: { children: ReactNode }) => <div className="text-xl font-semibold tabular-nums text-foreground">{children}</div>;

function Meter({ pct, tone }: { pct: number; tone?: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-muted" role="presentation">
      <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: tone ?? "var(--primary)" }} />
    </div>
  );
}

export function OpsSection({ ops, now }: { ops: Ops | undefined; now: number }) {
  if (!ops) return null;
  const ns = ops.net_ship, dl = ns?.download, sh = ns?.shipper, rv = ns?.review;
  const dlHold = dl?.state != null && dl.state !== "run" && dl.state !== "go";
  const need = sh?.need_per_h, rate = sh?.rate_1h;
  const short = need != null && rate != null && rate < need;
  const ci = ops.ci;
  return (
    <section aria-label="Operations" className="space-y-3">
      <h2 className="text-base font-semibold text-foreground">Operations</h2>
      <div className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2 lg:grid-cols-3">
        {dl && (
          <Card title="Download controller" tone={dlHold ? "warn" : undefined}>
            <Big>{dl.state ?? "—"}{dl.net_mode ? <span className="ml-2 text-[12px] font-normal text-muted-foreground">{dl.net_mode} mode</span> : null}</Big>
            <div>{fmt(dl.conns)} connections, {fmt(dl.gbit_s, 1)} Gbit/s now; {dl.mbit_s_15m != null ? fmt(dl.mbit_s_15m / 1000, 2) : "—"} Gbit/s over 15 min{dl.target_mbit_s ? ` against ${fmt(dl.target_mbit_s / 1000, 1)}` : ""}.</div>
            {dl.reason && <div>Reason: {dl.reason}.</div>}
            <div>Kill switch: {dl.kill_switch ?? "—"}.{dl.paused_staging_cap ? " Fetching is paused at the staging cap." : ""}</div>
          </Card>
        )}
        {sh && (
          <Card title="Shipping against need" tone={short ? "warn" : undefined}>
            <Big>{fmt(rate, 0)} <span className="text-[12px] font-normal text-muted-foreground">of {fmt(need, 0)} samples/h needed</span></Big>
            <Meter pct={need ? (100 * (rate ?? 0)) / need : 0} tone={short ? "var(--chart-warning)" : undefined} />
            <div>Backlog {fmt(sh.backlog)}; {fmt(sh.running_remaining)} more finishing in running waves; {fmt(sh.jobs)} ship jobs.</div>
            <div>6 h {fmt(sh.rate_6h, 0)} per hour, 24 h {fmt(sh.rate_24h, 0)} per hour.</div>
          </Card>
        )}
        {rv && (
          <Card title="Review and holds">
            <Big>{fmt(rv.review)} <span className="text-[12px] font-normal text-muted-foreground">in review ({fmt(rv.review_auto)} auto)</span></Big>
            <div>{fmt(rv.held_mux)} held as multiplexed, {fmt(rv.awaiting_ship)} awaiting ship, {fmt(rv.failed_final)} failed for good.</div>
          </Card>
        )}
        {ops.pooled?.present && (
          <Card title="Pooled donors">
            <Big>{fmt(ops.pooled.released)} <span className="text-[12px] font-normal text-muted-foreground">released, {fmt(ops.pooled.held)} still held</span></Big>
            <div>{fmt(ops.pooled.listed)} samples were held for pooled donors; released means shipped since.</div>
          </Card>
        )}
        {ops.repack?.present && (
          <Card title="Non-host repack" tone={ops.repack.errors ? "warn" : undefined}>
            <Big>{fmt(ops.repack.samples)} <span className="text-[12px] font-normal text-muted-foreground">samples in {fmt(ops.repack.studies)} studies</span></Big>
            <div>{fmt(ops.repack.old_kept)} old objects kept, awaiting a decision on deleting them.{ops.repack.errors ? ` ${ops.repack.errors} study did not publish and needs a rerun.` : ""}</div>
            {ops.repack.at ? <div>Last applied {new Date(ops.repack.at * 1000).toLocaleString()}.</div> : null}
          </Card>
        )}
        {ci && (
          <Card title="CI runner on Clipper">
            <Big>{ci.jobs && ci.jobs.length ? `${ci.jobs.length} running` : "None running"}</Big>
            <div>{ci.jobs && ci.jobs.length ? ci.jobs.map((j) => `${j.cores} cores, ${j.state.toLowerCase()}, ${j.elapsed}`).join("; ") : "No runner job is queued."}{ci.last_log_age_h != null ? ` Last log activity ${fmt(ci.last_log_age_h, 1)} h ago.` : ""}</div>
          </Card>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">Read from Clipper with each snapshot ({new Date(now).toLocaleTimeString()} on this page).</p>
    </section>
  );
}
