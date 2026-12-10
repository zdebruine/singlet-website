import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("recharts", async (orig) => ({ ...(await orig<typeof import("recharts")>()), ResponsiveContainer: () => null }));

import { CampusNetSection, type CampusNet } from "../components/hpc/CampusNet";

// A campus_net block as the Clipper collector (singlet-agents hpc/clipper/dashboard/campus_net.py) builds it from three hours
// of controller ticks in shadow mode, the last 13 minutes with a busy sign.
const BUSY = {"present": true, "kill_switch": "run", "mode": "shadow", "state": "hold", "now": {"ticks": 361, "covered_s": 1805, "delay_p50_ms": 1.2, "delay_p95_ms": 7.5, "noise_p50_ms": 0.5, "loss_p50_pct": 0.01, "loss_p95_pct": 0.01, "loss_base_pct": 0.01, "busy_pct": 44.3, "paused_pct": 0.0, "lost_probe_pct": 0.0, "gbit_mean": 1.0, "allow_gbit_mean": 2.0, "cuts": 1}, "day": {"ticks": 2160, "covered_s": 10800, "delay_p50_ms": 1.2, "delay_p95_ms": 7.5, "noise_p50_ms": 0.5, "loss_p50_pct": 0.01, "loss_p95_pct": 0.01, "loss_base_pct": 0.01, "busy_pct": 7.4, "paused_pct": 0.0, "lost_probe_pct": 0.0, "gbit_mean": 1.0, "allow_gbit_mean": 2.0, "cuts": 1}, "by_hour": [{"t": "2026-12-10T09:00:00Z", "gbit": 1.0, "allow_gbit": 2.0, "delay_p50_ms": 1.2, "delay_p95_ms": 1.2, "loss_p95_pct": 0.01, "busy_pct": 0.0, "paused_pct": 0.0, "cuts": 0, "covered_s": 3595}, {"t": "2026-12-10T10:00:00Z", "gbit": 1.0, "allow_gbit": 2.0, "delay_p50_ms": 1.2, "delay_p95_ms": 1.2, "loss_p95_pct": 0.01, "busy_pct": 0.0, "paused_pct": 0.0, "cuts": 0, "covered_s": 3600}, {"t": "2026-12-10T11:00:00Z", "gbit": 1.0, "allow_gbit": 2.0, "delay_p50_ms": 1.2, "delay_p95_ms": 7.5, "loss_p95_pct": 0.01, "busy_pct": 22.1, "paused_pct": 0.0, "cuts": 1, "covered_s": 3600}, {"t": "2026-12-10T12:00:00Z", "gbit": 1.0, "allow_gbit": 2.0, "delay_p50_ms": 7.5, "delay_p95_ms": 7.5, "loss_p95_pct": 0.01, "busy_pct": 100.0, "paused_pct": 0.0, "cuts": 0, "covered_s": 5}], "cuts": [{"t": "2026-12-10T11:46:45Z", "state": "cut", "to_gbit": 2.0, "reason": "cut: delay 7.5 ms over the floor"}], "target_ms": 5.0, "health": "congested", "health_reason": "a sign of a busy link in 44% of the last 30 min; downloads paused 0% of it"} as CampusNet;

describe("CampusNetSection", () => {
  it("shows the verdict, the signs and the cut", () => {
    render(<CampusNetSection cn={BUSY} />);
    expect(screen.getByText("Congested")).toBeTruthy();
    expect(screen.getByText("7.5 ms")).toBeTruthy();
    expect(screen.getAllByText("Would allow").length).toBeGreaterThan(0);
    expect(screen.getByText(/Shadow mode: measuring and logging only/)).toBeTruthy();
    expect(screen.getByText("Recent cuts and pauses (1)")).toBeTruthy();
    expect(screen.getByText("cut: delay 7.5 ms over the floor")).toBeTruthy();
  });
  it("says plainly when nothing is measured (static mode)", () => {
    render(<CampusNetSection cn={{ present: false, kill_switch: "run", health: "unknown", health_reason: "no measurements: the download controller is not running (static mode)" }} />);
    expect(screen.getByText("Not measured")).toBeTruthy();
    expect(screen.getByText(/downloads run in static mode/)).toBeTruthy();
  });
  it("shows the kill switch and renders nothing without a block", () => {
    const { container } = render(<CampusNetSection cn={undefined} />);
    expect(container.innerHTML).toBe("");
    render(<CampusNetSection cn={{ ...BUSY, kill_switch: "stop" }} />);
    expect(screen.getByText("Kill switch: downloads stopped")).toBeTruthy();
  });
});
