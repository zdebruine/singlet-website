/**
 * Every page quotes the atlas totals from one live source (/api/stats through useCorpusStats). The prerendered snapshot only
 * fills the first paint; the hook replaces it at once and keeps refreshing at least every 5 minutes.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const stats = vi.fn(async () => ({ cells_in_files: 155_225_061 }));
vi.mock("@/integrations/api/client", async (orig) => ({
  ...(await orig<typeof import("@/integrations/api/client")>()),
  apiClient: { stats: () => stats() },
}));
import { CORPUS_STATS_REFRESH_MS, useCorpusStats } from "@/components/site/kit";

function Cells() {
  const s = useCorpusStats();
  return <p>{s ? s.cells_in_files : "none"}</p>;
}

describe("live atlas totals", () => {
  it("replaces an old prerendered snapshot with the live value on mount", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["corpus-stats"], { cells_in_files: 131_801_731 }, { updatedAt: Date.parse("2026-12-13T00:00:00Z") });
    render(
      <QueryClientProvider client={qc}>
        <Cells />
      </QueryClientProvider>,
    );
    expect(screen.getByText("131801731")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("155225061")).toBeTruthy());
    expect(stats).toHaveBeenCalledTimes(1);
  });

  it("refreshes at least every 5 minutes", () => {
    expect(CORPUS_STATS_REFRESH_MS).toBeLessThanOrEqual(300_000);
  });
});
