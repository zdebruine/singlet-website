import { useQuery } from "@tanstack/react-query";
import { API_BASE } from "@/integrations/api/client";

/** One field of GET /api/cells/fields (functions/_shared/cells/fields.ts), with its live coverage. */
export interface CellFieldInfo {
  name: string;
  level: "cell" | "sample" | "study";
  ontology?: string[];
  /** Share of cells (and samples) that carry a value; null for per-cell ranges. */
  coverage?: { cells?: number; cells_share?: number; samples?: number; samples_share?: number } | null;
}

/** The fields a cell search can use, from the API itself. Undefined until it answers. */
export function useCellFields(): CellFieldInfo[] | undefined {
  const { data } = useQuery({
    queryKey: ["cell-fields"],
    queryFn: async ({ signal }) => {
      const r = await fetch(`${API_BASE}/api/cells/fields`, { signal, headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { fields?: CellFieldInfo[] };
      if (!Array.isArray(j.fields)) throw new Error("no fields");
      return j.fields;
    },
    staleTime: 3_600_000,
    retry: false,
  });
  return data;
}

/** The share of cells carrying `name`, 0 to 1, or null when unknown. */
export function cellShare(fields: CellFieldInfo[] | undefined, name: string): number | null {
  const s = fields?.find((f) => f.name === name)?.coverage?.cells_share;
  return typeof s === "number" ? s : null;
}
