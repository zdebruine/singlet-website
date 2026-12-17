import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const auth = vi.hoisted(() => ({ user: null as null | { id: string }, loading: false, openSignIn: vi.fn() }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));

import { percentText, UsageMeter } from "@/components/UsageMeter";
import { parseUsage } from "@/hooks/useUsage";

const answer = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
afterEach(() => {
  vi.unstubAllGlobals();
  auth.user = null;
  auth.openSignIn.mockClear();
});

describe("UsageMeter", () => {
  it("shows the percent as a meter, with sign-in when signed out", async () => {
    answer({ signed_in: false, percent: 12.3, resets_at: "2027-01-01T00:00:00.000Z", signed_out_share: 2 });
    render(<UsageMeter />);
    const meter = await screen.findByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "12");
    expect(meter).toHaveAttribute("aria-valuetext", "12% of this month's free use");
    expect(screen.getByText("12% of this month's free use")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(auth.openSignIn).toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/\$|USD|bytes|rows/);
  });

  it("has no sign-in line when signed in, and says when a used-up month starts again", async () => {
    auth.user = { id: "u1" };
    answer({ signed_in: true, percent: 100, resets_at: "2027-01-01T00:00:00.000Z", signed_out_share: null });
    render(<UsageMeter />);
    expect(await screen.findByText(/100% of this month's free use. It starts again on 1 January/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("hides when the percent is unknown or the request fails", async () => {
    for (const [body, status] of [[{ signed_in: false, percent: null, resets_at: "x", signed_out_share: null }, 200], [{}, 500]] as const) {
      answer(body, status);
      const { container, unmount } = render(<UsageMeter />);
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("rounds for reading", () => {
    expect([0, 0.1, 12.4, 99.9, 100].map(percentText)).toEqual(["0", "<1", "12", "99", "100"]);
    expect(parseUsage({ percent: 140 })?.percent).toBe(100);
    expect(parseUsage(null)).toBeNull();
  });
});
