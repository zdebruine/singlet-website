/**
 * What serving cells costs, and what a visitor may take before the next step is asked of them. One place for the
 * numbers, shared by the site (what the download panel says) and the Functions (what is enforced). No I/O here.
 *
 * The unit is the Cloudflare cost of a request as the data Worker already meters it
 * (workers/data/src/cidx.ts `estimateCost`: requests, CPU, R2 reads at list prices; egress is free). Three steps:
 *
 *   visitor without an account   up to FREE_VISITOR_COST_USD of serving cost a month, then asked to sign in
 *   free account                 up to FREE_ACCOUNT_COST_USD a month, then asked to subscribe
 *   subscriber                   SUBSCRIPTION_USD_PER_MONTH; beyond the account allowance only with usage billing on,
 *                                charged at MARGIN times the serving cost
 *
 * Not in use: the cap that is enforced is usage-cap.ts (docs/USAGE-CAP.md). docs/BILLING.md has the reasoning, what is and is not built, and the decisions still open.
 */

/** What a paying user is charged for each dollar it costs to serve them. */
export const MARGIN = 100;
export const FREE_VISITOR_COST_USD = 0.01;
export const FREE_ACCOUNT_COST_USD = 0.1;
export const SUBSCRIPTION_USD_PER_MONTH = 4.99;

/**
 * Serving cost per cell, measured: the data Worker charged $0.0031 (worst case) for 197,687 cells on 2026-12-02,
 * a mix of decoded exports and raw streams (scripts/cells/retrieval-bench.mjs). Sparse matches cost more per cell
 * than dense ones, so this is an average for estimates shown to people, never the amount charged.
 */
export const MEASURED = { cells: 197_687, cost_usd: 0.0031, on: "2026-12-02" };
export const COST_PER_CELL_USD = MEASURED.cost_usd / MEASURED.cells;

export type Tier = "visitor" | "account" | "subscriber";
/** What stands between the caller and more cells. */
export type NextStep = "sign_in" | "subscribe" | "enable_usage_billing" | null;

export interface Standing {
  tier: Tier;
  /** Serving cost used this calendar month (UTC), USD. */
  used_cost_usd: number;
  /** Free serving cost a month for this tier, USD. */
  allowance_cost_usd: number;
  remaining_cost_usd: number;
  /** About how many more cells the remaining allowance serves. */
  remaining_cells: number;
  /** Set when the allowance is spent. */
  next: NextStep;
  /** Charged so far this month beyond the allowance (usage billing), USD. */
  billed_usd: number;
}

export const allowanceFor = (tier: Tier): number => (tier === "visitor" ? FREE_VISITOR_COST_USD : FREE_ACCOUNT_COST_USD);

/** About what it costs to serve `cells` cells. */
export const costOfCells = (cells: number): number => Math.max(0, cells) * COST_PER_CELL_USD;
/** About how many cells `costUsd` of serving cost pays for. */
export const cellsForCost = (costUsd: number): number => Math.floor(Math.max(0, costUsd) / COST_PER_CELL_USD);
/** What a paying user is charged for `costUsd` of serving cost. */
export const priceOfCost = (costUsd: number): number => Math.max(0, costUsd) * MARGIN;
/** The usage price in the unit people think in: dollars per million cells. */
export const PRICE_PER_MILLION_CELLS_USD = priceOfCost(costOfCells(1_000_000));

/** Where a caller stands after `usedCostUsd` of serving cost this month. */
export function standing(tier: Tier, usedCostUsd: number, usageBilling = false): Standing {
  const allowance = allowanceFor(tier);
  const used = Math.max(0, usedCostUsd);
  const remaining = Math.max(0, allowance - used);
  const over = Math.max(0, used - allowance);
  const paying = tier === "subscriber" && usageBilling;
  const next: NextStep = remaining > 0 || paying ? null : tier === "visitor" ? "sign_in" : tier === "account" ? "subscribe" : "enable_usage_billing";
  return { tier, used_cost_usd: used, allowance_cost_usd: allowance, remaining_cost_usd: remaining, remaining_cells: paying ? Infinity : cellsForCost(remaining), next, billed_usd: paying ? priceOfCost(over) : 0 };
}

/** May this caller be served a request estimated at `requestCostUsd`? A request that starts inside the allowance is served whole. */
export function mayServe(s: Standing): boolean {
  return s.next === null;
}
