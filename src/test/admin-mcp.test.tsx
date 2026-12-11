import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
const auth = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: auth.user, loading: false, openSignIn: () => undefined }) }));
vi.mock("recharts", async (orig) => ({ ...(await orig<typeof import("recharts")>()), ResponsiveContainer: () => null }));

import AdminMcp from "../pages/AdminMcp";

const ROW = {
  id: 7, at: "2026-12-10T09:30:00.000Z", subject: "user:u1", user_id: "u1", email: "ada@example.org", display_name: "Ada", endpoint: "mcp",
  client: "Claude", tool: "get_study", args: '{"gse_id":"GSE138867"}', ok: 1, error: null, ms: 42, result_bytes: 900, session: null,
};
const BODY = {
  total: 1, limit: 100, offset: 0, generated_at: "2026-12-10T10:00:00Z", rows: [ROW],
  summary: {
    totals: { calls: 1, errors: 0, subjects: 1, users: 1, tools: 1, clients: 1, public_calls: 0 },
    per_day: [{ day: "2026-12-10", calls: 1, errors: 0, subjects: 1 }],
    per_tool: [{ tool: "get_study", calls: 1, errors: 0, subjects: 1, p50_ms: 42 }],
    top_users: [{ subject: "user:u1", user_id: "u1", email: "ada@example.org", display_name: "Ada", calls: 1, tools: 1, days_active: 1, first_at: ROW.at, last_at: ROW.at, errors: 0 }],
    per_client: [{ client: "Claude", calls: 1, subjects: 1, errors: 0 }],
    repeat: { subjects: 1, two_plus_days: 0, five_plus_days: 0, signed_in_two_plus_days: 0 },
    sequences: [],
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  auth.user = null;
});

describe("/admin/mcp", () => {
  it("asks a signed-out visitor to sign in and fetches nothing", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<MemoryRouter><AdminMcp /></MemoryRouter>);
    expect(screen.getByText(/Sign in with an admin account/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the summaries and the log, and expands a call to its arguments", async () => {
    auth.user = { id: "admin" };
    const fetchMock = vi.fn(async () => Response.json(BODY));
    vi.stubGlobal("fetch", fetchMock);
    render(<MemoryRouter initialEntries={["/admin/mcp?days=30&tool=get_study"]}><AdminMcp /></MemoryRouter>);
    expect(await screen.findByText("Top users")).toBeTruthy();
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toMatch(/days=30&tool=get_study/);
    expect(screen.getAllByText("ada@example.org").length).toBe(2);
    expect(screen.getAllByText("42 ms").length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Show arguments" }));
    expect(screen.getByText(/"gse_id": "GSE138867"/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /CSV/ }).getAttribute("href")).toBe("/api/admin/mcp-calls?days=30&tool=get_study&format=csv");
  });
});
