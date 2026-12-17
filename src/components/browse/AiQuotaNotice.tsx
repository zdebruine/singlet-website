import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAiQuota, type AiQuota } from "@/lib/ai-quota";
import { useAuth } from "@/components/auth/AuthProvider";
import { percentText } from "@/components/UsageMeter";
import { useUsage } from "@/hooks/useUsage";

/** Beside the interpretation chips: what percent of this month's free use is gone, asked again after each AI search. */
export function AiQuotaBadge({ className }: { className?: string }) {
  const quota = useAiQuota("search");
  const { user, loading } = useAuth();
  const { usage } = useUsage({ enabled: !loading, refreshKey: `${user?.id ?? ""}:${quota?.used ?? ""}` });
  if (!usage) return null;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-[13px] text-muted-foreground whitespace-nowrap tabular", className)}
      title="Repeated questions come from cache and use none."
    >
      <span className={cn("font-medium", usage.percent >= 90 ? "text-warning" : "text-foreground/80")}>{percentText(usage.percent)}%</span>
      of this month's free use
    </span>
  );
}

/**
 * Shown above the results when the month's free use is spent. The
 * results underneath come from the built-in vocabulary reading of the same words.
 */
export function AiQuotaExceeded({ quota, message }: { quota: AiQuota; message: string }) {
  const { user, openSignIn } = useAuth();
  const anon = quota.kind === "anon";
  return (
    <div className="warning-surface px-4 py-3 mb-3 flex flex-wrap items-start gap-x-4 gap-y-2" role="status">
      <Sparkles size={15} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium">{message}</p>
        <p className="mt-0.5 text-[12px] opacity-80">Narrowing the list and keyword search keep working without limit.</p>
      </div>
      {anon && !user && (
        <button type="button" onClick={() => openSignIn({ reason: "Signing in is free and gives you your own monthly allowance." })} className="btn-primary btn-sm shrink-0">
          Sign in for your own allowance
        </button>
      )}
    </div>
  );
}
