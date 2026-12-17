/** The explorer's tabs after Compare: genes across cell types, cells per sample, slides, and quality. Each reads its state from the address. */
import { useMemo, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { fmtInt } from "@/lib/catalog-display";
import { useWidth } from "@/hooks/useWidth";
import type { SampleQc } from "@/integrations/api/types";
import { loadGene, loadSlide, loadStudySlides, type SlideData } from "@/lib/spatial-data";
import { composition, compositionCsv, compositionTitle } from "@/lib/study-cells";
import type { ContrastRowView } from "@/lib/study-contrasts";
import { compositionTest } from "@/lib/explore/de";
import { design, FDR, geneValues, list, markersFor, MIN_CELLS, MIN_UNITS, strongest } from "@/lib/explore/model";
import { csv } from "@/lib/explore/save-figure";
import { compositionFrom, levelUnits, splits, useGenes, useUnits, type Split, type Study } from "@/lib/explore/study";
import { count, figureAsk, matrixTitle, plural, qualityTitle, RULE, sayContrast, separates, shareTitle, type Shift } from "@/lib/explore/titles";
import { paint, ShareBars, useStudyCells } from "@/components/study/CellShares";
import { Slide } from "@/components/study/SpatialSection";
import { DotMatrix, fmtQ, meanOf, ramp, RampBar, Spots, STEPS, Strips, UnitHeatmap, type MatrixRow, type UnitRow } from "./charts";
import type { Comparison } from "./compare";
import { FigureCard, GeneField, Genes, Seg } from "./FigureCard";

export type Set_ = (patch: Record<string, string | null>) => void;
type Table = (string | number | null)[][];
export interface ViewProps {
  s: Study;
  get: (key: string) => string | null;
  set: Set_;
}

export function Head({ big, children, right }: { big: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="head">
      {big != null && <span className="big">{big}</span>}
      <p className="what">{children}</p>
      {right}
    </div>
  );
}
const here = () => window.location.href;
const l2 = (v: number) => Math.log2(v + 1);

/** Symbols that start with the text, the exact one first. */
export function geneFinder(s: Study) {
  return (q: string): string[] => {
    if (!s.x) return [q.toUpperCase()];
    const g = s.x.genes;
    const exact = g.find(q);
    const up = q.toUpperCase();
    const out = exact >= 0 ? [g.name(exact)] : [];
    for (let i = 0; i < g.symbols.length && out.length < 8; i++) if (i !== exact && g.symbols[i].toUpperCase().startsWith(up) && !out.includes(g.symbols[i])) out.push(g.symbols[i]);
    return out;
  };
}

// ── genes ───────────────────────────────────────────────────────────────────

const MAX_GENES = 24;
const MAX_TYPES = 8;

export function chosenSplit(s: Study, name: string | null): Split | null {
  const all = splits(s.grid);
  return name === "none" ? null : (all.find((x) => x.name === name) ?? (name ? null : all[0] ?? null));
}

export function GenesView({ s, get, set, v }: ViewProps & { v: Comparison | null }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [box2, width2] = useWidth<HTMLDivElement>();
  const g = s.groups!;
  const split = chosenSplit(s, get("split"));
  const levels = useMemo(() => split?.levels ?? [{ name: "all samples", reference: false, gsms: s.samples.map((x) => x.gsm_id) }], [split, s.samples]);
  const units = useMemo(() => levelUnits(s, levels), [s, levels]);
  const types = useMemo(() => g.at(1, levels.flatMap((l) => l.gsms)).filter((t) => g.h.nodes[t.node].id).slice(0, MAX_TYPES), [g, levels]);
  const label = (node: number) => g.h.nodes[node].label;
  const markers = useMemo(() => markersFor(types.map((t) => label(t.node)), s.x!.genes.find), [types, s.x]); // eslint-disable-line react-hooks/exhaustive-deps
  const asked = get("genes");
  const leading = useMemo(() => {
    if (!v?.now || asked !== "leading") return [];
    const { up, down } = strongest(v.now, 8);
    return [...up, ...down].map((i) => s.x!.genes.name(v.now!.keep[i]));
  }, [v?.now, s.x, asked]);
  const genes = useMemo(() => {
    const extra = get("gene");
    const all = asked === "leading" ? leading : asked ? asked.split(",") : [...(extra ? [extra] : []), ...markers];
    return [...new Set(all.map((x) => s.x!.genes.find(x)).filter((i) => i >= 0))].slice(0, MAX_GENES);
  }, [asked, leading, markers, s.x, get]);
  const names = genes.map((i) => s.x!.genes.name(i));
  const xs = useGenes(s, genes);
  const ready = genes.length > 0 && xs.every(Boolean);
  const put = (next: string[]) => set({ genes: next.length ? next.join(",") : null });
  const hasRef = !!levels[0]?.reference;
  const tiles = get("plot") === "heatmap";
  const unit = units.kind;

  const rows = useMemo(() => {
    if (!ready) return [];
    return types.flatMap((t) =>
      levels.map((l, k) => {
        const per = xs.map((x) => geneValues(g, x!, t.node, units.levels[k].map((u) => u.gsms)));
        const means = per.map(meanOf);
        return { t, k, l, means, units: means[0]?.units ?? 0 };
      })
    );
  }, [ready, types, levels, units, xs, g]);
  const kept = rows.filter((r) => rows.some((o) => o.t.node === r.t.node && o.units > 0));
  const { shift, high } = useMemo(() => {
    let shift: Shift | null = null;
    let high: { gene: string; type: string; mean: number } | null = null;
    for (const r of kept)
      r.means.forEach((m, j) => {
        if (!m) return;
        if (!high || m.mean > high.mean) high = { gene: names[j], type: label(r.t.node), mean: m.mean };
        const first = kept.find((o) => o.t.node === r.t.node && o.k === 0)?.means[j];
        if (r.k === 0 || !first || m.units < 2 || first.units < 2) return;
        const diff = m.mean - first.mean;
        if (!shift || Math.abs(diff) > Math.abs(shift.diff)) shift = { gene: names[j], type: label(r.t.node), level: r.l.name, diff };
      });
    return { shift: shift as Shift | null, high: high as { gene: string; type: string } | null };
  }, [kept, names]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = types.find((t) => g.h.nodes[t.node].id === get("cell")) ?? (shift ? types.find((t) => label(t.node) === shift.type) : null) ?? types[0];
  // what else the record says of a unit: the first row after the main factor that varies
  const other = s.grid.rows.find((r, i) => i > 0 && !r.constant && r.label.toLowerCase() !== split?.name.toLowerCase() && r.runs.length < s.grid.columns.length);
  const noteOf = (gsm: string) => {
    const i = s.grid.columns.indexOf(gsm);
    return other?.runs.find((r) => i >= r.from && i < r.to)?.value ?? "";
  };
  const heat = useMemo<UnitRow[]>(() => {
    if (!ready || !chosen) return [];
    return levels.flatMap((l, k) => {
      const sets = units.levels[k].map((u) => u.gsms);
      const per = xs.map((x) => geneValues(g, x!, chosen.node, sets));
      return units.levels[k].map((u, j) => ({ key: `${k}|${u.id}`, group: l.name, level: k, name: u.id, note: noteOf(u.gsms[0]), cpm: per.map((p) => p[j].cpm) })).filter((r) => r.cpm.some((y) => y !== null));
    });
  }, [ready, chosen, levels, units, xs, g]); // eslint-disable-line react-hooks/exhaustive-deps
  const apart = names.filter((_, j) => {
    const of = (k: number) => heat.filter((r) => r.level === k).flatMap((r) => (r.cpm[j] === null ? [] : [r.cpm[j]!]));
    const [a, b] = [of(0), of(1)];
    return a.length >= 2 && b.length >= 2 && (Math.min(...a) > Math.max(...b) || Math.min(...b) > Math.max(...a));
  });
  const title = matrixTitle(split ? shift : null, high, levels[0].name);
  const title2 = split && chosen && levels.length > 1 ? separates(apart, levels[1].name, levels[0].name, unit) : `The same genes in every ${unit}`;

  return (
    <>
      <Head
        big={names.length}
        right={<Seg label="Figure" value={tiles ? "heatmap" : "dots"} options={[["dots", "Dots"], ["heatmap", "Heatmap"]]} onPick={(p) => set({ plot: p === "dots" ? null : p })} />}
      >
        {names.length === 1 ? "gene" : "genes"} across <b>{count(types.length, "cell type")}</b>
        {split && <>, split by <b>{split.name}</b></>}. Every row is built from {unit}s.
      </Head>
      <div className="lookup">
        <GeneField find={geneFinder(s)} onPick={(x) => put([x, ...names.filter((n) => n !== x)].slice(0, MAX_GENES))} label="Add a gene" />
        {names.map((n) => (
          <span key={n} className="chip">
            <i>{n}</i>
            <button type="button" aria-label={`Remove ${n}`} onClick={() => put(names.filter((x) => x !== n))}>×</button>
          </span>
        ))}
        <button type="button" className="chip" aria-pressed={!asked} onClick={() => set({ genes: null, gene: null })}>Marker genes</button>
        {v?.chosen && v.chosen.status !== "few" && <button type="button" className="chip" aria-pressed={asked === "leading"} onClick={() => set({ genes: "leading" })}>Leading genes, {v.chosen.label}</button>}
      </div>
      {genes.length === 0 && asked === "leading" && !v?.error ? (
        <div className="shim tall" aria-busy="true" aria-label="Testing" />
      ) : genes.length === 0 ? (
        <p className="note">Add a gene to see it across the cell types of this study.</p>
      ) : !ready ? (
        <div className="shim tall" aria-busy="true" aria-label="Loading genes" />
      ) : (
        <div className="stack">
          <FigureCard
            title={title}
            genes={names}
            cap={tiles ? `Color is the mean across ${unit}s of log2 counts per million. The scale stays fixed when genes or rows change.` : `Dot size is the share of cells with at least one count. Color is the mean across ${unit}s of log2 counts per million. Both scales stay fixed when genes or rows change.`}
            meta={`Unit: ${unit} · ${unit}s with fewer than ${MIN_CELLS} cells of a type are left out of that row · cell types at the lineage level`}
            name={`${s.gse}_genes_by_cell_type`}
            table={() => csv([["cell_type", "group", `${unit}s`, "gene", "mean_log2_cpm", "share_expressing"], ...kept.flatMap((r) => r.means.map((m, j) => [label(r.t.node), r.l.name, r.units, names[j], m?.mean ?? null, m?.share ?? null]))] as Table)}
            asks={[figureAsk(s.gse, s.title, "What do these genes say about the cells here?", `These genes are on my screen across its cell types${split ? `, split by ${split.name}` : ""}: ${names.join(", ")}.\n\nSay which cell types each one marks, which of them shift between the groups, and which other genes would settle an unclear label. ${RULE}`, here())]}
          >
            <div ref={box} className="scroll">
              <DotMatrix
                genes={names}
                tiles={tiles}
                reference={hasRef}
                unit={unit}
                width={width}
                label={`${title}. ${names.join(", ")} by cell type.`}
                rows={kept.map((r): MatrixRow => ({ key: `${r.t.node}|${r.k}`, head: r.k === 0 ? label(r.t.node) : undefined, sub: r.k === 1 ? `${fmtInt(r.t.cells)} cells` : undefined, label: r.l.name, level: r.k, units: r.units, cells: r.means }))}
              />
            </div>
          </FigureCard>
          {chosen && heat.length > 0 && (
            <FigureCard
              title={title2}
              genes={names}
              cap={<>The same genes in {plural(label(chosen.node))}, one row per {unit}. Color is log2 counts per million on the scale above.</>}
              meta={`Unit: ${unit} · ${plural(label(chosen.node))} · ${count(heat.length, unit)}${other ? ` · ${other.label.toLowerCase()} shown beside each` : ""}`}
              name={`${s.gse}_genes_by_${unit}`}
              table={() => csv([["group", unit, ...names], ...heat.map((r) => [r.group, r.name, ...r.cpm])] as Table)}
              asks={[figureAsk(s.gse, s.title, "Which of these genes hold up?", `I am looking at ${names.join(", ")} in ${plural(label(chosen.node))}, one value per ${unit}.\n\nSay which of them separate the groups, whether any ${unit} drives a difference alone, and which hold in other studies. ${RULE}`, here())]}
            >
              <div ref={box2} className="scroll">
                <UnitHeatmap genes={names} rows={heat} width={width2} reference={hasRef} label={`${title2}, ${label(chosen.node)}`} />
              </div>
            </FigureCard>
          )}
        </div>
      )}
    </>
  );
}

// ── cells ───────────────────────────────────────────────────────────────────

export function CellsView({ s, get, set, c }: ViewProps & { c: ContrastRowView | null }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [box2, width2] = useWidth<HTMLDivElement>();
  const [all, setAll] = useState(false);
  // the expression summary holds the same cells by type; the cells tables answer for a study without one
  const { data, isError } = useStudyCells(s.gse, s.x === null);
  const order = s.grid.columns;
  const [bars, full] = useMemo(() => [7, 60].map((n) => (s.groups ? compositionFrom(s.groups, order, n) : data ? composition(data, order, n) : null)), [s.groups, data, order]);
  const units = useUnits(s, c);
  const by = get("plot") === "count" ? "cells" : "share";
  const levelOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of s.grid.main?.levels ?? []) for (const g of l.gsms) m.set(g, m.has(g) ? `${m.get(g)} + ${l.name}` : l.name);
    return (g: string) => (s.grid.main ? (m.get(g) ?? "not stated") : null);
  }, [s.grid]);
  const cmp = useMemo(() => {
    if (!full || !units) return null;
    const at = new Map(full.samples.map((g, i) => [g, i]));
    const sum = (by: number[], gs: string[]) => gs.reduce((a, g) => a + (by[at.get(g) ?? -1] ?? 0), 0);
    const us = units.units.map((u) => ({ ...u, total: sum(full.totals, u.gsms) })).filter((u) => u.total >= MIN_CELLS);
    const n = [1, 0].map((k) => us.filter((u) => u.side === k).length);
    const groups = full.groups.map((g) => ({ g, per: us.map((u) => sum(g.by, u.gsms)) }));
    const types = groups.filter((x) => x.g.kind === "type");
    const paired = units.paired && us.every((u) => us.some((o) => o.side !== u.side && o.pair === u.pair));
    const tested = !units.blocked && Math.min(...n) >= MIN_UNITS && types.length >= 3 && (!units.paired || paired);
    const d = design(us, paired);
    const r = tested ? compositionTest(Float64Array.from(groups.flatMap((x) => x.per)), groups.length, us.length, d.X, d.p, d.k) : null;
    return { us, n, tested, types: types.map((x) => ({ ...x, q: r ? r.q[groups.indexOf(x)] : NaN, diff: r ? r.diff[groups.indexOf(x)] : NaN })) };
  }, [full, units]);

  if (s.x === null && (isError || data === null)) return <p className="note">The cell labels of this study could not be read. Try again in a minute.</p>;
  if (!bars || !full) return <div className="shim tall" aria-busy="true" aria-label="Loading cells" />;
  const cell = s.spatial ? "spot" : "cell";
  const hits = cmp?.types.filter((t) => t.q < FDR).length ?? 0;
  const unit = units?.kind ?? "sample";
  const top = cmp?.types.slice().sort((a, b) => Number(b.q < FDR) - Number(a.q < FDR) || b.g.cells - a.g.cells).slice(0, 10).sort((a, b) => b.g.cells - a.g.cells) ?? [];
  const title2 = c && cmp ? (cmp.tested ? shareTitle(cmp.types.map((t) => ({ label: t.g.label, q: t.q, diff: t.diff })), c.test.name) : `Shares of each cell type in ${c.test.name} and ${c.reference.name}, as measured`) : "";
  return (
    <>
      <Head
        big={cmp?.tested ? `${hits} of ${cmp.types.length}` : fmtInt(full.groups.filter((g) => g.kind === "type").length)}
        right={<Seg label="Bar width" value={by === "cells" ? "count" : "share"} options={[["share", "Share"], ["count", "Count"]]} onPick={(p) => set({ plot: p === "share" ? null : p })} />}
      >
        {cmp?.tested && c ? (
          <>cell types change their share of {cell}s between <b>{c.test.name}</b> and <b>{c.reference.name}</b>, tested across <b>{cmp.n[0]} vs {cmp.n[1]} {unit}s</b>.</>
        ) : (
          <>cell types at the lineage level in <b>{fmtInt(full.cells)}</b> labeled {cell}s.</>
        )}
      </Head>
      <div className={c && cmp ? "cols" : "stack"}>
        <FigureCard
          title={compositionTitle(bars)}
          cap={by === "share" ? `Each bar is one sample. Width is the share of that sample's ${cell}s.` : `Each bar is one sample. Width is the number of ${cell}s called.`}
          meta={`${fmtInt(bars.cells)} ${cell}s in ${count(bars.samples.length, "sample")} · ${cell}s without a call are pale`}
          name={`${s.gse}_cells_by_type`}
          table={() => compositionCsv(full, levelOf)}
          asks={[figureAsk(s.gse, s.title, "Are these cell types what the tissue should hold?", `Its largest cell types are ${full.groups.filter((g) => g.kind === "type").slice(0, 8).map((g) => `${g.label} (${fmtInt(g.cells)})`).join(", ")}.\n\nCompare this mix with other studies of the same tissue and assay. Point out a type that is missing or overrepresented, and say whether the way the samples were prepared explains it.`, here())]}
        >
          <div ref={box}>
            <ShareBars c={bars} levelOf={levelOf} by={by} unit={cell} width={width} limit={all ? bars.samples.length : 36} />
          </div>
          {bars.samples.length > 36 && <button type="button" className="bt sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${fmtInt(bars.samples.length)} samples`}</button>}
        </FigureCard>
        {c && cmp && top.length > 0 && (
          <FigureCard
            title={title2}
            cap={`Each dot is one ${unit}'s share for that cell type. Shares sum to one within a ${unit}, so a rise in one type lowers the others.`}
            meta={`Unit: ${unit} · ${cmp.n[0]} vs ${cmp.n[1]} · ${cmp.tested ? "moderated t-test on logit shares · q in bold passes 5%" : (units?.blocked ?? `a test needs ${MIN_UNITS} ${unit}s on each side`)}`}
            name={`${s.gse}_shares_${c.id}`}
            table={() => csv([["cell_type", "group", unit, "cells", "share", "q"], ...cmp.types.flatMap((t) => cmp.us.map((u, j) => [t.g.label, u.side ? c.test.name : c.reference.name, u.id, t.per[j], t.per[j] / u.total, t.q]))] as Table)}
            asks={[figureAsk(s.gse, s.title, "Do other studies find the same shift in cells?", `In ${sayContrast(c)}, the share of these cell types changes: ${cmp.types.filter((t) => t.q < FDR).map((t) => `${t.g.label} (${t.diff > 0 ? "up" : "down"})`).join(", ") || "none passes"}.\n\nFind studies with the same comparison and check whether these shares move the same way, with one value per donor or sample. Say where sorting or dissociation could explain a shift.`, here())]}
          >
            <div ref={box2}>
              <Strips
                rows={top.map((t) => ({
                  key: t.g.key,
                  label: t.g.label,
                  swatch: paint(bars.groups.find((g) => g.key === t.g.key) ?? { ...t.g, kind: "rest" }, Math.max(0, bars.groups.findIndex((g) => g.key === t.g.key))),
                  values: [0, 1].map((k) => cmp.us.flatMap((u, j) => (u.side === k ? [{ v: t.per[j] / u.total, name: u.id }] : []))),
                  right: cmp.tested ? { text: fmtQ(t.q), strong: t.q < FDR } : undefined,
                }))}
                groups={[{ name: c.reference.name, level: 0 }, { name: c.test.name, level: 1 }]}
                reference
                width={width2}
                scale="share"
                title={`share of the ${unit}'s ${cell}s, log scale`}
                unit={unit}
                rightTitle={cmp.tested ? "q" : undefined}
                label={title2}
              />
            </div>
          </FigureCard>
        )}
      </div>
    </>
  );
}

// ── tissue ──────────────────────────────────────────────────────────────────

const SLIDES = 8;
interface GeneSlide {
  gsm: string;
  slide: SlideData;
  counts: Float64Array;
}

/** One gene on several slides, one request per slide. */
function useSlides(s: Study, gsms: string[], gene: string | null) {
  const entries = useQuery({ queryKey: ["spatial-study", s.gse], queryFn: ({ signal }) => loadStudySlides(s.gse, fetch, signal), staleTime: 600_000, retry: 1 });
  const list = useMemo(() => {
    const at = new Map(s.grid.columns.map((g, i) => [g, i]));
    return (entries.data?.samples ?? []).filter((x) => at.has(x.gsm)).sort((a, b) => at.get(a.gsm)! - at.get(b.gsm)!);
  }, [entries.data, s.grid]);
  const want = gsms.length ? list.filter((x) => gsms.includes(x.gsm)) : list.slice(0, SLIDES);
  const slides = useQueries({ queries: want.map((x) => ({ queryKey: ["spatial-slide", s.gse, x.gsm], queryFn: ({ signal }: { signal: AbortSignal }) => loadSlide(x, fetch, signal), staleTime: 600_000, retry: 1 })) });
  const counts = useQueries({
    queries: want.map((x, i) => {
      const d = slides[i].data;
      const n = d ? d.spots.filter((p) => p.col !== null).length : 0;
      return { queryKey: ["spatial-gene", x.gsm, gene], queryFn: ({ signal }: { signal: AbortSignal }) => loadGene(x.gsm, n, gene!, fetch, signal).then((r) => r.counts), enabled: !!gene && n > 0, staleTime: Infinity, retry: 0 };
    }),
  });
  const ready: GeneSlide[] = want.flatMap((x, i) => (slides[i].data && counts[i].data ? [{ gsm: x.gsm, slide: slides[i].data!, counts: counts[i].data! }] : []));
  const error = counts.find((q) => q.error)?.error ?? slides.find((q) => q.error)?.error ?? entries.error;
  return { list, want, ready, loading: entries.isLoading || slides.some((q) => q.isLoading) || counts.some((q) => q.isLoading), error: error ? (error instanceof Error ? error.message : "The slides could not be read.") : null };
}
const per10k = (x: GeneSlide) => x.slide.spots.filter((p) => p.inTissue).map((p) => ({ x: p.x, y: p.y, v: p.col === null || !p.umis ? null : (x.counts[p.col] / p.umis) * 1e4 }));
function scaleMax(xs: GeneSlide[]): number {
  const v = xs.flatMap((x) => per10k(x).flatMap((p) => (p.v ? [p.v] : []))).sort((a, b) => a - b);
  return Math.max(1, v[Math.floor(v.length * 0.99)] ?? 1);
}
function SlideMap({ x, max, width, label }: { x: GeneSlide; max: number; width: number; label: string }) {
  const p = useMemo(() => {
    const pts = per10k(x);
    let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const q of x.slide.spots) box = [Math.min(box[0], q.x), Math.min(box[1], q.y), Math.max(box[2], q.x), Math.max(box[3], q.y)];
    return { box, x: pts.map((q) => q.x), y: pts.map((q) => q.y), t: pts.map((q) => (q.v === null ? 0 : Math.round(Math.min(1, Math.log1p(q.v) / Math.log1p(max)) * (STEPS - 1)))) };
  }, [x, max]);
  return <Spots x={p.x} y={p.y} t={p.t} r={x.slide.spotRadius} width={width} box={p.box} colors={(i) => ramp(i / (STEPS - 1))} label={label} />;
}
const tick = (v: number) => (v < 10 ? v.toFixed(1) : fmtInt(Math.round(v)));

export function TissueView({ s, get, set }: ViewProps) {
  const [box, width] = useWidth<HTMLDivElement>(1100);
  const [box2, width2] = useWidth<HTMLDivElement>();
  const [box3, width3] = useWidth<HTMLDivElement>();
  const fallback = useMemo(() => (s.groups && s.x ? (markersFor(s.groups.at(1, s.groups.h.samples).map((t) => s.groups!.h.nodes[t.node].label), s.x.genes.find)[0] ?? null) : null), [s.groups, s.x]);
  const gene = get("gene") ?? fallback;
  const second = get("with");
  const one = get("slide");
  const t = useSlides(s, [], gene);
  const levels = s.grid.main?.levels ?? [{ name: "all slides", reference: false, gsms: s.grid.columns }];
  const levelOf = (g: string) => levels.findIndex((l) => l.gsms.includes(g));
  const max = useMemo(() => scaleMax(t.ready), [t.ready.length, gene]); // eslint-disable-line react-hooks/exhaustive-deps
  const find = geneFinder(s);
  const cpm = (x: GeneSlide) => {
    let [sum, all] = [0, 0];
    for (const p of x.slide.spots) if (p.col !== null) (sum += x.counts[p.col], all += p.umis);
    return all ? (sum / all) * 1e6 : 0;
  };
  const shares = t.ready.map((x) => {
    const on = per10k(x).filter((p) => p.v !== null);
    return { gsm: x.gsm, level: levelOf(x.gsm), n: on.length, share: on.filter((p) => p.v! > 0).length / Math.max(1, on.length), cpm: cpm(x) };
  });
  const best = [...shares].sort((a, b) => b.share - a.share);
  // the slide that shows the gene best stands for the rest until one is chosen
  const at = one && t.list.some((x) => x.gsm === one) ? one : (best[0]?.gsm ?? t.want[0]?.gsm ?? "");
  const pair = useSlides(s, second && at && !t.loading ? [at] : ["none"], second);
  if (!t.loading && !t.list.length) return <p className="note">This study has no slide with spot positions.</p>;
  const n = t.want.length;
  const per = levels.map((l, k) => ({ l, n: t.want.filter((x) => levelOf(x.gsm) === k).length })).filter((x) => x.n);
  const title = !gene ? "" : t.loading ? `${gene} on ${count(n, "slide")}` : best.length && best[0].share > 0 ? `${gene} is found in ${Math.round(best[0].share * 100)}% of spots on ${best[0].gsm} and ${Math.round(best[best.length - 1].share * 100)}% on ${best[best.length - 1].gsm}` : `${gene} is not detected on these slides`;
  const oneSlide = get("plot") === "one";
  const cols = width < 480 ? 1 : width < 760 ? 2 : Math.min(4, Math.max(2, n));
  const w = Math.floor((width - (cols - 1) * 20) / cols);
  const a = t.ready.find((x) => x.gsm === at);
  const b = pair.ready[0];
  const strip = shares.length > 1;
  return (
    <>
      <Head big={n || ""} right={<Seg label="Slides" value={oneSlide ? "one" : "all"} options={[["all", "All slides"], ["one", "One slide"]]} onPick={(p) => set({ plot: p === "one" ? "one" : null })} />}>
        {n === 1 ? "slide" : "slides"}{gene && !oneSlide && <> colored by <b><i>{gene}</i></b> on one scale</>}
        {s.grid.main && per.length > 0 && <>: {list(per.map((x) => `${x.n} ${x.l.name}`))}</>}.
        {t.list.length > n && ` The first ${n} of ${t.list.length} are shown.`}
      </Head>
      {t.error && <p className="note" role="alert">{t.error}</p>}
      {oneSlide ? (
        <section className="fig one">
          <label className="pickslide">Slide <select value={at} onChange={(e) => set({ slide: e.target.value })}>{t.list.map((x) => <option key={x.gsm} value={x.gsm}>{x.gsm}{levelOf(x.gsm) >= 0 ? `, ${levels[levelOf(x.gsm)].name}` : ""}</option>)}</select></label>
          {!one && t.loading ? <div className="shim tall" aria-busy="true" aria-label="Loading the slides" /> : at && <Slide key={at} gse={s.gse} sample={at} studySamples={t.list} startGene={gene} />}
        </section>
      ) : !gene ? (
        <p className="note">Choose a gene to color the slides.</p>
      ) : (
        <div className="stack">
          <FigureCard
            title={title}
            genes={[gene]}
            cap="Each point is one spot at its place on the slide. Color is counts per 10,000 in the spot, log scale, the same on every slide."
            meta={`Unit: spot · ${fmtInt(shares.reduce((x, y) => x + y.n, 0))} spots on ${count(t.ready.length, "slide")} · a spot is 55 µm wide and holds several cells, so color is tissue signal at that place`}
            name={`${s.gse}_${gene}_slides`}
            table={() => csv([["slide", "group", "spots", "share_of_spots", "counts_per_million"], ...shares.map((x) => [x.gsm, levels[x.level]?.name ?? "", x.n, x.share, x.cpm])] as Table)}
            asks={[figureAsk(s.gse, s.title, `Which cells explain where ${gene} is?`, `I am looking at ${gene} on its slides (${t.want.map((x) => x.gsm).join(", ")}).\n\nSay which cell types could carry ${gene} in this tissue, which other genes should show the same pattern if that is right, and whether the slides of each group agree. A spot holds several cells.`, here())]}
          >
            <div ref={box}>
              {t.loading && !t.ready.length ? (
                <div className="shim tall" aria-busy="true" aria-label="Loading slides" />
              ) : (
                <>
                  <div className="slides" style={{ gridTemplateColumns: `repeat(${cols},minmax(0,1fr))` }}>
                    {t.want.map((e) => {
                      const x = t.ready.find((r) => r.gsm === e.gsm);
                      const k = levelOf(e.gsm);
                      return (
                        <div key={e.gsm}>
                          <button type="button" className="tl" data-figure-label aria-pressed={e.gsm === at} onClick={() => set({ slide: e.gsm })}>
                            <b>{e.gsm}</b> {k >= 0 && levels[k].name}
                          </button>
                          {x ? <SlideMap x={x} max={max} width={w} label={`${gene} on ${e.gsm}`} /> : <div className="shim" style={{ height: w }} aria-busy="true" />}
                        </div>
                      );
                    })}
                  </div>
                  <svg width={260} height={34} role="img" aria-label={`Color scale, 0 to ${tick(max)} counts per 10,000`}>
                    <RampBar x={14} y={14} w={130} left="0" right={`${tick(max)} per 10,000`} />
                  </svg>
                </>
              )}
            </div>
          </FigureCard>
          <div className={strip ? "cols" : "stack"}>
            <FigureCard
              title={second ? `${gene} and ${second} on slide ${at}` : `A second gene on slide ${at}`}
              genes={[gene, ...(second ? [second] : [])]}
              cap="Two genes on the same slide, each on its own scale."
              meta={`Slide ${at}${a ? ` · ${fmtInt(per10k(a).length)} spots` : ""}`}
              name={`${s.gse}_${at}_${gene}${second ? `_${second}` : ""}`}
            >
              <GeneField find={find} onPick={(g) => set({ with: g })} label="Second gene" />
              {pair.error && second && <p className="note" role="alert">{pair.error}</p>}
              <div ref={box2} className="slides" style={{ gridTemplateColumns: "repeat(2,minmax(0,1fr))" }}>
                {[{ g: gene, x: a, m: max }, { g: second, x: b, m: b ? scaleMax([b]) : 1 }].map((p, i) =>
                  p.x && p.g ? (
                    <div key={i}>
                      <p className="tl" data-figure-label><i>{p.g}</i></p>
                      <SlideMap x={p.x} max={p.m} width={Math.floor((width2 - 20) / 2)} label={`${p.g} on ${at}`} />
                      <svg width={Math.floor((width2 - 20) / 2)} height={26} role="img" aria-label={`0 to ${tick(p.m)} counts per 10,000`}><RampBar x={14} y={8} w={70} left="0" right={`${tick(p.m)} per 10,000`} /></svg>
                    </div>
                  ) : second || i === 0 ? <div key={i} className="shim" aria-busy="true" /> : <p key={i} className="tiny">Choose a second gene to set beside <i>{gene}</i>.</p>
                )}
              </div>
            </FigureCard>
            {strip && (
              <FigureCard
                title={`${gene} over each whole slide`}
                genes={[gene]}
                cap="Counts summed over each slide. One dot per slide, so the dots are the replicates."
                meta={`Unit: slide · ${per.map((x) => `${x.n} ${x.l.name}`).join(", ")} · shown as measured, without a test`}
                name={`${s.gse}_${gene}_by_slide`}
                table={() => csv([["slide", "group", "counts_per_million"], ...shares.map((x) => [x.gsm, levels[x.level]?.name ?? "", x.cpm])] as Table)}
              >
                <div ref={box3}>
                  <Strips
                    rows={[{ key: gene, label: gene, values: levels.map((_, k) => shares.filter((x) => x.level === k).map((x) => ({ v: x.cpm, name: x.gsm }))) }]}
                    groups={levels.map((l, k) => ({ name: l.name, level: k }))}
                    reference={!!levels[0].reference}
                    width={width3}
                    scale="log1p"
                    title="counts per million over the whole slide, log scale"
                    unit="slide"
                    empty="no slide shown"
                    label={`${gene} summed over each slide`}
                  />
                </div>
              </FigureCard>
            )}
          </div>
        </div>
      )}
    </>
  );
}

// ── quality ─────────────────────────────────────────────────────────────────

const pctOf = (v: number | null) => (v === null ? null : v <= 1 ? v * 100 : v);
const MEASURES: { key: string; label: string; of: (q: SampleQc) => number | null; scale: "log" | "linear" }[] = [
  { key: "cells", label: "Cells called", of: (q) => q.n_cells_called, scale: "log" },
  { key: "genes", label: "Median genes per cell", of: (q) => q.median_genes, scale: "linear" },
  { key: "umi", label: "Median counts per cell", of: (q) => q.median_umi, scale: "log" },
  { key: "mito", label: "Mitochondrial reads, %", of: (q) => pctOf(q.median_mito_fraction), scale: "linear" },
  { key: "mapping", label: "Reads mapped, %", of: (q) => pctOf(q.mapping_rate), scale: "linear" },
  { key: "incells", label: "Reads in cells, %", of: (q) => pctOf(q.fraction_reads_in_cells), scale: "linear" },
  { key: "saturation", label: "Sequencing saturation, %", of: (q) => pctOf(q.sequencing_saturation), scale: "linear" },
];

export function QualityView({ s, get }: ViewProps) {
  const [box, width] = useWidth<HTMLDivElement>();
  const split = chosenSplit(s, get("split"));
  const levels = split?.levels ?? [{ name: "all samples", reference: false, gsms: s.samples.map((x) => x.gsm_id) }];
  const rows = MEASURES.map((m) => ({
    m,
    values: levels.map((l) => l.gsms.map((g) => ({ name: g, v: s.qc.has(g) ? m.of(s.qc.get(g)!) : null }))),
  })).filter((r) => r.values.flat().some((v) => v.v !== null));
  if (!rows.length) return <p className="note">No quality summary is stored for this study.</p>;
  const num = (vs: { v: number | null }[]) => vs.flatMap((v) => (v.v === null ? [] : [v.v]));
  const apart = levels.length < 2 ? [] : rows.filter((r) => {
    const [a, b] = [num(r.values[0]), num(r.values[1])];
    return a.length >= 3 && b.length >= 3 && (Math.min(...a) > Math.max(...b) || Math.min(...b) > Math.max(...a));
  }).map((r) => r.m.label.toLowerCase().replace(", %", ""));
  const title = levels.length < 2 ? "Quality of each sample" : qualityTitle(apart, levels[1].name, levels[0].name);
  return (
    <>
      <Head big={fmtInt(s.samples.length)}>
        {s.samples.length === 1 ? "sample" : "samples"} passed quality control, with <b>{fmtInt(s.cells)}</b> {s.spatial ? "spots" : "cells"} called{split && <>, shown by <b>{split.name}</b></>}.
      </Head>
      <FigureCard
        title={title}
        cap="Each row is one measure on its own scale. A difference in depth between the groups can pass for a difference in expression."
        meta={`Unit: sample · cells and counts per cell on a log scale`}
        name={`${s.gse}_quality`}
        table={() => csv([["sample", "group", ...rows.map((r) => r.m.label)], ...levels.flatMap((l, k) => l.gsms.map((g, j) => [g, l.name, ...rows.map((r) => r.values[k][j].v)]))] as Table)}
        asks={[figureAsk(s.gse, s.title, "Could quality explain the differences?", "Read each sample's quality measures and compare the groups. Say whether depth, cells called or mitochondrial share differ between them, and what to adjust for or leave out before comparing expression.", here())]}
      >
        <div ref={box}>
          <Strips
            rows={rows.map((r) => ({ key: r.m.key, label: r.m.label, values: r.values }))}
            groups={levels.map((l, k) => ({ name: l.name, level: k }))}
            reference={!!levels[0].reference}
            width={width}
            scale="linear"
            perRow={rows.map((r) => r.m.scale)}
            unit="sample"
            empty="not stored"
            label={title}
          />
        </div>
      </FigureCard>
    </>
  );
}

export const NoExpression = () => (
  <p className="note">
    <b>Gene comparisons are not ready for this study yet.</b> They are prepared study by study. Its cells, quality and <Genes text="slides" /> are here already.
  </p>
);
