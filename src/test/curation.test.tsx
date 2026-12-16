import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxisBlocks } from "../components/site/AxisBlocks";
import { CURATION_AXES, parseCuration } from "../lib/curation";

const dir = path.resolve(__dirname, "../../public/data/benchmarks");
const read = (axis: string) => JSON.parse(fs.readFileSync(path.join(dir, `curation-${axis}.json`), "utf8"));

afterEach(() => vi.unstubAllGlobals());

describe("curation benchmark files", () => {
  it.each(CURATION_AXES)("%s parses and either carries a check or says it is not yet measured", (axis) => {
    const c = parseCuration(read(axis), axis);
    expect(c).not.toBeNull();
    if (c!.state === "measured") expect(c!.how_well.checks.some((k) => k.independent)).toBe(true);
    else expect(c!.how_well.reason).toMatch(/\S/);
    expect(read(axis).conclusion).toMatch(c!.state === "measured" ? /Consistency check/ : /^Not yet measured/);
  });

  it("keeps the pluripotent stem cell result in the cell type file", () => {
    const heads = parseCuration(read("cell-type"), "cell-type")!.how_well.checks[0].headline!;
    expect(heads.find((g) => g.gate === "CL:0002248")?.agreement).toBe(0);
  });
});

describe("AxisBlocks", () => {
  it("builds blocks 2 to 4 from the file and says not yet measured where there is no check", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      const m = /curation-([a-z-]+)\.json/.exec(url);
      return m ? { ok: true, json: async () => read(m[1]) } : { ok: false };
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AxisBlocks axis="anatomy" field="tissue" source="GEO tissue key" failures={["cortex alone is ambiguous"]} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText(/Not yet measured/)).toBeTruthy());
    expect(screen.getByText(/this catalog reads it for/)).toBeTruthy();
    expect(screen.getByText(/99\.9%/)).toBeTruthy();
  });
});
