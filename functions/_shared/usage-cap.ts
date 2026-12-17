/**
 * The monthly cap on what one person may cost, in one place for the data Worker (which keeps the ledger: workers/data/src/ledger.ts) and the
 * website. Amounts are Cloudflare list prices plus model tokens per UTC calendar month; docs/USAGE-CAP.md has the prices and what they buy.
 * People are only ever shown a percent.
 */

/** USD per UTC calendar month. `CIDX_LIMITS` on the data Worker ({"monthly": {...}}) overrides any of them. */
export const MONTHLY_USD = {
  /** a signed-in account, with every API key and connected assistant it has */
  account: 1.0,
  /** one browser, signed out */
  browser: 0.1,
  /** one network address calling from outside the site with no key and no browser id (Python, R, curl) */
  direct: 0.1,
  /** everything signed out from one network address together, so clearing cookies does not start again */
  network: 1.0,
};
export type MonthlyUsd = typeof MONTHLY_USD;

/** Percent of the month's allowance used after this request; on every answer of the data Worker's POST routes and of the site's exports. */
export const USAGE_HEADER = "X-Usage-Percent";

/** UTC calendar month, "2026-12". */
export function usageMonth(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

/** Start of the next UTC calendar month, ms. */
export function usageResetsAt(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** Share of `limit` used, 0 to 100 with one decimal. Anything used shows as at least 0.1, and 100 only when nothing is left. */
export function usagePercent(used: number, limit: number): number {
  if (!(used > 0)) return 0;
  if (used >= limit) return 100;
  return Math.min(99.9, Math.max(0.1, Math.round((used / limit) * 1000) / 10));
}

/** Plain words for a refusal. */
export function allowanceUsedMessage(signedIn: boolean, now = Date.now()): string {
  if (!signedIn) return "You have used the free amount for this month. Sign in (free) to keep going.";
  const date = new Date(usageResetsAt(now)).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return `You have used this month's allowance. It starts again on ${date}.`;
}

export interface AllowanceUsedBody {
  /** rate_limited: what is left is held by the caller's own requests that are still running */
  error: "allowance_used" | "rate_limited";
  message: string;
  signed_in: boolean;
  percent: number;
  resets_at: string;
}

export function allowanceUsedBody(signedIn: boolean, now = Date.now()): AllowanceUsedBody {
  return { error: "allowance_used", message: allowanceUsedMessage(signedIn, now), signed_in: signedIn, percent: 100, resets_at: new Date(usageResetsAt(now)).toISOString() };
}

/** The month is not used up yet, but the caller's running requests may use what is left: wait for them. */
export function allowanceHeldBody(signedIn: boolean, percent: number, now = Date.now()): AllowanceUsedBody {
  return { ...allowanceUsedBody(signedIn, now), error: "rate_limited", percent, message: "Your other requests are still running and may use what is left of this month's allowance. Try again when they finish." };
}

/** An IPv6 subscriber usually holds a whole /64, so an address is counted by its first four groups. IPv4 and IPv4-mapped addresses stay as they are. */
export function normalizeIp(ip: string): string {
  const v = ip.trim();
  if (!v.includes(":") || /^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(v)) return v;
  const [head, tail = ""] = v.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = v.includes("::") && tail ? tail.split(":") : [];
  const fill = v.includes("::") ? Array(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0") : [];
  const groups = [...headGroups, ...fill, ...tailGroups].slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""));
  return `${groups.join(":")}::/64`;
}
