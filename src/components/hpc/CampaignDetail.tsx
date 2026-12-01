import { lazy, Suspense, type ReactNode } from "react";
import { groupReasons, share, since, type BetaProgress } from "@/lib/beta-progress";

// The former /campaign page, folded into the HPC dashboard: progress toward the coverage target, finish estimates, the queue ahead of
// the H100s, samples published per day, and why samples are set aside. Data: GET /api/beta/progress (counts only).

const ReadyQueue = lazy(() => import("@/components/campaign/ReadyQueue"));
const ProjectionTable = lazy(() => import("@/components/campaign/ProjectionTable"));

const nf = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-US"));

function Meter({ label, value, target }: { label: string; value: number; target: number }) {
  const p = share(value, target);
  return (
    <div>
      <div className="flex justify-between gap-3 text-[14px]">
        <span className="text-foreground">{label}</span>
        <span className="text-right tabular-nums text-muted-foreground">{nf(value)} of {nf(target)} ({p < 1 && p > 0 ? p.toFixed(1) : Math.round(p)}%)</span>
      </div>
      <div className="mt-1.5 h-2.5 rounded bg-muted" role="img" aria-label={`${label}: ${nf(value)} of ${nf(target)}`}>
        <div className="h-2.5 rounded bg-primary" style={{ width: `${Math.max(p, value > 0 ? 0.6 : 0)}%` }} />
      </div>
    </div>
  );
}

const Block = ({ title, note, children, wide }: { title: string; note?: ReactNode; children: ReactNode; wide?: boolean }) => (
  <section className={`rounded-lg border border-border p-3${wide ? " min-[700px]:col-span-2" : ""}`}>
    <h2 className="text-base font-semibold text-foreground">{title}</h2>
    {note && <p className="mt-1 text-[13px] text-muted-foreground">{note}</p>}
    <div className="mt-3">{children}</div>
  </section>
);

function PerDay({ rows }: { rows: { date: string; published: number }[] }) {
  const last = rows.slice(-21);
  const max = Math.max(1, ...last.map((r) => r.published));
  return (
    <div className="flex h-24 items-end gap-1" role="img" aria-label="Samples published per day">
      {last.map((r) => (
        <div key={r.date} className="flex-1" title={`${r.date}: ${nf(r.published)} samples`}>
          <div className="rounded-t bg-primary/80" style={{ height: `${Math.max(2, (96 * r.published) / max)}px` }} />
        </div>
      ))}
    </div>
  );
}

export function CampaignProgress({ p, now }: { p: BetaProgress; now: number }) {
  const pub = p.published, c = p.campaign, target = p.alpha;
  return (
    <div className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2">
      {target && pub && (
        <Block title="Progress toward the coverage target" note={`The target is the size of the previous catalog: ${nf(target.studies)} studies. Newest sample published ${since(pub.last_publish, now)}.`}>
          <div className="space-y-4">
            <Meter label="Studies" value={pub.studies} target={target.studies} />
            <Meter label="Samples" value={pub.samples} target={target.samples} />
            <Meter label="Cells called" value={pub.cells} target={target.cells} />
          </div>
        </Block>
      )}
      {c && c.projection && Array.isArray(c.projection.campaigns) && c.projection.campaigns.length > 0 && (
        <Block title="Estimated finish if the current pace holds" wide>
          <Suspense fallback={<div className="h-[260px]" />}><ProjectionTable projection={c.projection} nowMs={now} /></Suspense>
        </Block>
      )}
      {c && Array.isArray(c.ready_history) && c.ready_history.length > 1 && (
        <Block title="Work queued ahead of the H100s">
          <Suspense fallback={<div className="h-[330px]" />}><ReadyQueue points={c.ready_history} nowMs={now} /></Suspense>
        </Block>
      )}
      {c && c.per_day.length > 1 && (
        <Block title="Samples published per day">
          <PerDay rows={c.per_day} />
          <div className="mt-1 flex justify-between text-[12px] text-muted-foreground"><span>{c.per_day.slice(-21)[0]?.date}</span><span>{c.per_day[c.per_day.length - 1]?.date}</span></div>
        </Block>
      )}
    </div>
  );
}

export function SetAside({ p }: { p: BetaProgress }) {
  const c = p.campaign;
  if (!c) return null;
  const excluded = groupReasons(c.excluded_reasons), held = groupReasons(c.held_reasons);
  if (!excluded.length && !held.length) return null;
  const list = (rows: { reason: string; count: number }[]) => (
    <ul className="mt-2 space-y-1.5 text-[14px]">
      {rows.map((r) => (
        <li key={r.reason} className="flex justify-between gap-4 border-b border-border/60 pb-1.5">
          <span className="text-foreground">{r.reason}</span>
          <span className="tabular-nums text-muted-foreground">{nf(r.count)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <Block title="Why samples are set aside" wide>
      <div className="grid gap-6 sm:grid-cols-2">
        {excluded.length > 0 && <div><h3 className="text-[14.5px] font-medium text-foreground">Excluded</h3>{list(excluded)}</div>}
        {held.length > 0 && (
          <div>
            <h3 className="text-[14.5px] font-medium text-foreground">Held privately</h3>
            {list(held)}
            <p className="mt-2 text-[13px] text-muted-foreground">Held samples are processed and stored. They are published once their donors can be told apart.</p>
          </div>
        )}
      </div>
    </Block>
  );
}
