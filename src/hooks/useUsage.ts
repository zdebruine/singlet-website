import { useCallback, useEffect, useState } from "react";
import { buildApiUrl } from "@/integrations/api/client";

/** GET /api/usage: how much of this month's free use is gone. */
export interface Usage {
  signedIn: boolean;
  /** 0 to 100 of the limit that stops this visitor first. */
  percent: number;
  /** ISO time the month starts again (UTC). */
  resetsAt: string;
  /** Percent used of what everybody signed out on this network shares; null when signed in. */
  signedOutShare: number | null;
}

/** The answer as the meter shows it, or null when the server could not read the percent (the meter then hides). */
export function parseUsage(v: unknown): Usage | null {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof r.percent !== "number" || !Number.isFinite(r.percent)) return null;
  return {
    signedIn: r.signed_in === true,
    percent: Math.min(100, Math.max(0, r.percent)),
    resetsAt: typeof r.resets_at === "string" ? r.resets_at : "",
    signedOutShare: typeof r.signed_out_share === "number" ? r.signed_out_share : null,
  };
}

/**
 * This visitor's use of the month. `refreshKey` asks again when it changes (after a download, or on signing in), and `refresh` does so by
 * hand. `usage` is null while loading, when the request failed and when there is nothing to show.
 */
export function useUsage(opts: { enabled?: boolean; refreshKey?: unknown } = {}): { usage: Usage | null; loading: boolean; refresh: () => void } {
  const { enabled = true, refreshKey } = opts;
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    fetch(buildApiUrl("/api/usage"), { signal: ctrl.signal, credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (ctrl.signal.aborted) return;
        setUsage(parseUsage(body));
        setLoading(false);
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setUsage(null);
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [enabled, refreshKey, asked]);

  return { usage, loading, refresh };
}
