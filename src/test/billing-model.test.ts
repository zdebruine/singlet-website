import { describe, expect, it } from "vitest";
import { cellsForCost, costOfCells, FREE_ACCOUNT_COST_USD, FREE_VISITOR_COST_USD, MARGIN, mayServe, MEASURED, PRICE_PER_MILLION_CELLS_USD, priceOfCost, standing, SUBSCRIPTION_USD_PER_MONTH } from "../../functions/_shared/billing-model";

describe("billing model", () => {
  it("holds the three steps the owner set (2026-12-02): $0.01 without an account, $0.10 with one, then $4.99 a month at 100 times cost", () => {
    expect(FREE_VISITOR_COST_USD).toBe(0.01);
    expect(FREE_ACCOUNT_COST_USD).toBe(0.1);
    expect(SUBSCRIPTION_USD_PER_MONTH).toBe(4.99);
    expect(MARGIN).toBe(100);
  });

  it("turns the measured serving cost into cells and back", () => {
    expect(costOfCells(MEASURED.cells)).toBeCloseTo(MEASURED.cost_usd, 10);
    // $0.01 of serving cost is about 640,000 cells; $0.10 about 6.4 million.
    expect(cellsForCost(FREE_VISITOR_COST_USD)).toBeGreaterThan(600_000);
    expect(cellsForCost(FREE_VISITOR_COST_USD)).toBeLessThan(680_000);
    expect(cellsForCost(FREE_ACCOUNT_COST_USD)).toBeGreaterThan(6_000_000);
    expect(costOfCells(-5)).toBe(0);
  });

  it("charges a paying user 100 times the serving cost", () => {
    expect(priceOfCost(0.02)).toBeCloseTo(2, 10);
    expect(PRICE_PER_MILLION_CELLS_USD).toBeCloseTo(100 * costOfCells(1_000_000), 10);
    expect(PRICE_PER_MILLION_CELLS_USD).toBeGreaterThan(1.4);
    expect(PRICE_PER_MILLION_CELLS_USD).toBeLessThan(1.8);
  });

  it("asks a visitor to sign in once the visitor allowance is spent, and not before", () => {
    const before = standing("visitor", 0.004);
    expect(before.next).toBeNull();
    expect(mayServe(before)).toBe(true);
    expect(before.remaining_cost_usd).toBeCloseTo(0.006, 10);
    const after = standing("visitor", 0.01);
    expect(after.next).toBe("sign_in");
    expect(mayServe(after)).toBe(false);
    expect(after.remaining_cells).toBe(0);
  });

  it("asks an account to subscribe at $0.10, and a subscriber to turn usage billing on", () => {
    expect(standing("account", 0.05).next).toBeNull();
    expect(standing("account", 0.1).next).toBe("subscribe");
    expect(standing("subscriber", 0.05).next).toBeNull();
    expect(standing("subscriber", 0.25).next).toBe("enable_usage_billing");
  });

  it("bills only the cost beyond the allowance, and only with usage billing on", () => {
    const s = standing("subscriber", 0.25, true);
    expect(s.next).toBeNull();
    expect(s.billed_usd).toBeCloseTo((0.25 - FREE_ACCOUNT_COST_USD) * MARGIN, 10);
    expect(s.remaining_cells).toBe(Infinity);
    expect(standing("subscriber", 0.05, true).billed_usd).toBe(0);
    expect(standing("account", 0.5).billed_usd).toBe(0);
  });
});
