/**
 * What a study holds, at a glance: each way its samples divide (the compared groups, the cell types the labeller called, tissue,
 * disease, sex, assay) as plain lines with a pale bar behind each for its share, as the search page's filter rail draws coverage.
 * What every sample shares is said once in a line beneath. Shares count cells called in the files where they are known, else samples.
 */
import type { CSSProperties } from "react";
import { fmtCompact, fmtInt, protocolLabel } from "@/lib/catalog-display";
import type { GsmRow } from "@/integrations/api/types";
import type { StudyGrid } from "@/lib/study-grid";
import type { Composition as Cells } from "@/lib/study-cells";

export interface Part {
  label: string;
  samples: number;
  cells: number | null;
  /** 0 to 1, of the facet's whole */
  share: number;
}
export interface Facet {
  name: string;
  parts: Part[];
  /** a note under the facet's name */
  note?: string;
}

const SHOWN = 6;
const blank = (v: string | null | undefined) => !v || /^(n\/?a|none|unknown|not (applicable|available|stated|specified)|missing|-+)$/i.test(v.trim());

/** One facet from a value per sample; the smaller values fold into "n more" past SHOWN. */
export function facetOf(name: string, samples: GsmRow[], pick: (s: GsmRow) => string | null | undefined, cellsOf: (g: string) => number | null): Facet | null {
  const by = new Map<string, { samples: number; cells: number; known: boolean }>();
  for (const s of samples) {
    const v = pick(s);
    if (blank(v)) continue;
    const key = v!.trim();
    const e = by.get(key) ?? { samples: 0, cells: 0, known: true };
    const c = cellsOf(s.gsm_id);
    e.samples += 1;
    if (c == null) e.known = false;
    else e.cells += c;
    by.set(key, e);
  }
  if (!by.size) return null;
  return facet(name, [...by].map(([label, e]) => ({ label, samples: e.samples, cells: e.known ? e.cells : null })));
}

function facet(name: string, raw: { label: string; samples: number; cells: number | null }[], note?: string): Facet {
  const byCells = raw.every((p) => p.cells != null);
  const size = (p: { samples: number; cells: number | null }) => (byCells ? (p.cells as number) : p.samples);
  const sorted = [...raw].sort((a, b) => size(b) - size(a) || a.label.localeCompare(b.label));
  const kept = sorted.length > SHOWN + 1 ? sorted.slice(0, SHOWN) : sorted;
  const rest = sorted.slice(kept.length);
  if (rest.length)
    kept.push({ label: `${rest.length} more`, samples: rest.reduce((a, p) => a + p.samples, 0), cells: byCells ? rest.reduce((a, p) => a + (p.cells as number), 0) : null });
  const whole = sorted.reduce((a, p) => a + size(p), 0) || 1;
  return { name, note, parts: kept.map((p) => ({ ...p, share: size(p) / whole })) };
}

/** The facets of a study, in reading order, and the values every sample shares. */
export function studyFacets(samples: GsmRow[], grid: StudyGrid | null, cells: Cells | null, cellsOf: (g: string) => number | null, spots: boolean) {
  const out: Facet[] = [];
  if (grid?.main && grid.main.levels.length > 1) {
    const levels = grid.main.levels.map((l) => {
      const known = l.gsms.every((g) => cellsOf(g) != null);
      return { label: l.name, samples: l.gsms.length, cells: known ? l.gsms.reduce((a, g) => a + (cellsOf(g) ?? 0), 0) : null };
    });
    out.push(facet(grid.main.name.replace(/^./, (c) => c.toUpperCase()), levels));
  }
  if (cells && cells.cells > 0) {
    const types = cells.groups.map((g) => ({ label: g.label, samples: g.by.filter((n) => n > 0).length, cells: g.cells }));
    const f = facet(spots ? "Spot types" : "Cell types", types, "lineage, called from expression");
    // keep the labeller's own order: largest first, the smaller types together, then the cells without a call
    f.parts = types.map((p) => ({ ...p, share: p.cells / cells.cells }));
    out.push(f);
  }
  const main = grid?.main?.name.toLowerCase() ?? "";
  const same: string[] = [];
  const add = (name: string, pick: (s: GsmRow) => string | null | undefined) => {
    if (main.includes(name.toLowerCase())) return;
    const f = facetOf(name, samples, pick, cellsOf);
    if (!f) return;
    if (f.parts.length === 1 && f.parts[0].samples === samples.length) same.push(f.parts[0].label);
    else out.push(f);
  };
  add("Tissue", (s) => s.tissue ?? s.tissue_group);
  add("Disease", (s) => (s.facts?.disease?.length ? s.facts.disease.map((d) => d.label ?? d.id).join(", ") : s.disease));
  add("Sex", (s) => s.sex);
  add("Assay", (s) => s.assay_family ?? (s.protocol ? protocolLabel(s.protocol) : null));
  return { facets: out, same };
}

export function Composition({ facets, same, unit }: { facets: Facet[]; same: string[]; unit: string }) {
  if (!facets.length && !same.length) return null;
  return (
    <section className="sec comp" aria-labelledby="comp-h">
      <h2 id="comp-h">What the study holds</h2>
      {facets.length > 0 && (
        <div className="facets">
          {facets.map((f) => (
            <div key={f.name} className="facet">
              <h3>
                {f.name}
                {f.note && <small>{f.note}</small>}
              </h3>
              <ul>
                {f.parts.map((p) => (
                  <li key={p.label} style={{ "--share": `${(100 * p.share).toFixed(1)}%` } as CSSProperties} title={`${p.label}: ${fmtInt(p.samples)} ${p.samples === 1 ? "sample" : "samples"}${p.cells != null ? `, ${fmtInt(p.cells)} ${unit}s` : ""} (${Math.round(100 * p.share)}%)`}>
                    <span className="pl">{p.label}</span>
                    <span className="pn">{p.cells != null ? fmtCompact(p.cells) : `${fmtInt(p.samples)}`}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <p className="same">
        {facets.length > 0 && <>Bars show each value's share of the {facets.every((f) => f.parts.every((p) => p.cells != null)) ? `${unit}s` : "samples"}. </>}
        {same.length > 0 && (
          <>
            Every sample: <span className="v">{same.join(" · ")}</span>
          </>
        )}
      </p>
    </section>
  );
}
