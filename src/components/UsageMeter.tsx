import { useAuth } from "@/components/auth/AuthProvider";
import { useUsage, type Usage } from "@/hooks/useUsage";
import { cn } from "@/lib/utils";

/** "12", "0" or "<1": whole percents read better than tenths, and 100 is shown only once it is reached. */
export function percentText(percent: number): string {
  if (percent <= 0) return "0";
  if (percent < 1) return "<1";
  return String(percent >= 100 ? 100 : Math.min(99, Math.round(percent)));
}

/** "1 January": the day the month starts again, in UTC as the limit counts it. */
export function resetDay(iso: string): string | null {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : null;
}

/** The bar itself, for a page that already holds the numbers. */
export function UsageBar({ usage, onSignIn, className }: { usage: Usage; onSignIn?: () => void; className?: string }) {
  const { percent, signedIn } = usage;
  const text = `${percentText(percent)}% of this month's free use`;
  const day = resetDay(usage.resetsAt);
  return (
    <div className={cn("text-[12.5px] text-muted-foreground", className)}>
      <div
        className="h-1 w-full overflow-hidden rounded-full bg-secondary"
        role="meter"
        aria-label="Free use this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-valuetext={text}
      >
        <div className={cn("h-full rounded-full", percent >= 90 ? "bg-warning" : "bg-primary")} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1.5 tabular">
        {text}
        {day && percent >= 100 ? `. It starts again on ${day}` : ""}
      </p>
      {!signedIn && onSignIn && (
        <p className="mt-0.5">
          <button type="button" onClick={onSignIn} className="min-h-6 text-[var(--accent-text)] underline underline-offset-2">
            Sign in
          </button>{" "}
          (free) for more.
        </p>
      )}
    </div>
  );
}

/** A thin bar with the percent of this month's free use. Shows nothing when the percent cannot be read. */
export function UsageMeter({ refreshKey, className }: { refreshKey?: unknown; className?: string }) {
  const { user, loading, openSignIn } = useAuth();
  const { usage } = useUsage({ enabled: !loading, refreshKey: `${user?.id ?? ""}:${String(refreshKey ?? "")}` });
  if (!usage) return null;
  return <UsageBar usage={usage} onSignIn={() => openSignIn()} className={className} />;
}
