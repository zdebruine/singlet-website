/** What changed between two groups: the tests by cell type, the ranked genes, and one gene across cell types. Used by the explorer and the study page. */
import { useMemo, type ReactNode } from "react";
import { useWidth } from "@/hooks/useWidth";
import type { ContrastRowView } from "@/lib/study-contrasts";
import { FDR, geneValues, MIN_CELLS, MIN_UNITS, strongest, type Effects, type Units } from "@/lib/explore/model";
import { csv } from "@/lib/explore/save-figure";
import { typePlans, useGenes, useTests, useUnits, type Study, type Test, type TypePlan } from "@/lib/explore/study";
import { count, effectsTitle, figureAsk, geneTitle, plural, RULE, sayContrast } from "@/lib/explore/titles";
import { fmtInt } from "@/lib/catalog-display";
import { studyAsks } from "@/lib/study-prompts";
import { RankedEffects, Strips, Volcano, meanOf, type EffectRow } from "./charts";
import { FigureCard, Genes } from "./FigureCard";

export interface Comparison {
  c: ContrastRowView;
  units: Units;
  types: TypePlan[];
  finer: TypePlan[];
  chosen: TypePlan | null;
  tests: Map<number, Test>;
  now: Effects | null;
  error: string | null;
  /** strongest gene of the chosen cell type */
  lead: string | null;
}

/** Everything a comparison's figures need. `cell` is a Cell Ontology id; without one, the tested cell type with the most cells. */
export function useComparison(s: Study, c: ContrastRowView | null, cell: string | null, run: "all" | "one" | "none" = "all"): Comparison | null {
  const units = useUnits(s, c);
  const types = useMemo(() => (s.groups && units ? typePlans(s.groups, units, 1) : []), [s.groups, units]);
  const finer = useMemo(() => (s.groups && units ? typePlans(s.groups, units, 2) : []), [s.groups, units]);
  const chosen = [...types, ...finer].find((t) => t.id === cell) ?? types.find((t) => t.status === "tested") ?? types.find((t) => t.status === "effects") ?? null;
  const tests = useTests(s, c, units, types, chosen, run);
  const test = chosen ? tests.get(chosen.node) : undefined;
  const now = test?.data ?? null;
  const lead = useMemo(() => {
    if (!now || !s.x) return null;
    const { up, down } = strongest(now, 1);
    const i = [...up, ...down].sort((a, b) => (now.status === "tested" ? Math.abs(now.t[b]) - Math.abs(now.t[a]) : Math.abs(now.lfc[b]) - Math.abs(now.lfc[a])))[0];
    return i === undefined ? null : s.x.genes.name(now.keep[i]);
  }, [now, s.x]);
  if (!c || !units) return null;
  return { c, units, types, finer, chosen, tests, now, error: test?.error ?? null, lead };
}

const sides = (n: [number, number]) => `${n[0]} vs ${n[1]}`;

export function TypeCards({ v, onPick }: { v: Comparison; onPick: (id: string) => void }) {
  const unit = v.units.kind;
  const list = v.chosen && !v.types.includes(v.chosen) ? [v.chosen, ...v.types] : v.types;
  const on = list.filter((t) => t.status !== "few");
  const few = list.filter((t) => t.status === "few");
  return (
    <div className="lins" role="group" aria-label="Cell types">
      {on.map((t) => {
        const r = v.tests.get(t.node);
        const e = r?.data;
        const chosen = t.node === v.chosen?.node;
        return (
          <button key={t.node} type="button" className={chosen ? "lin on" : "lin"} aria-pressed={chosen} onClick={() => onPick(t.id)}>
            <span className="n" title={t.label}>{t.label}</span>
            <span className="s">{sides(t.n)} {unit}s</span>
            {t.status === "effects" ? (
              <span className="s">Effects only{v.units.blocked ? "" : `: a test needs ${MIN_UNITS} per side`}</span>
            ) : e ? (
              <>
                <span className="v"><b>{fmtInt(e.hits)}</b> {e.hits === 1 ? "gene" : "genes"}</span>
                <span className="split" aria-hidden="true">
                  {e.hits > 0 && <><i style={{ flex: e.hits - e.up, background: "var(--down)" }} /><i style={{ flex: e.up, background: "var(--up)" }} /></>}
                </span>
              </>
            ) : (
              <span className="s">{r?.error ? "Could not be tested" : r?.coming ? "Testing…" : "Choose to test"}</span>
            )}
          </button>
        );
      })}
      {few.length > 0 && (
        <div className="lin no">
          <span className="n">{few.length === 1 ? few[0].label : `${few.length} more cell types`}</span>
          <span className="s">Fewer than 2 {unit}s on a side have {MIN_CELLS} or more of these cells.</span>
        </div>
      )}
    </div>
  );
}

const rowsOf = (s: Study, e: Effects, at: number[]): EffectRow[] => at.map((i) => ({ gene: s.x!.genes.name(e.keep[i]), lfc: e.lfc[i], half: e.half[i], q: e.q[i] }));
/** "Effects" without a test say why. */
export const whyNot = (v: Comparison) => v.units.blocked ?? `A test needs ${MIN_UNITS} ${v.units.kind}s on each side with ${MIN_CELLS} or more cells. Here it is ${v.chosen ? sides(v.chosen.n) : "fewer"}.`;

export function EffectsFigure({ s, v, plot = "ranked", n = 12, gene, onGene, href }: { s: Study; v: Comparison; plot?: "ranked" | "volcano"; n?: number; gene: string | null; onGene: (g: string) => void; href?: string }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const { c, now: e, chosen } = v;
  if (!chosen) return null;
  if (v.error) return <p className="note" role="alert">{v.error}</p>;
  if (!e) return <div className="shim tall" aria-busy="true" aria-label={`Testing ${chosen.label}`} />;
  const name = (i: number) => s.x!.genes.name(e.keep[i]);
  const { title, genes } = effectsTitle(e, name, c.test.name, chosen.label);
  const top = strongest(e, n);
  const tested = e.status === "tested";
  const volcano = plot === "volcano" && tested;
  const unit = v.units.kind;
  const said = `${c.test.name} against ${c.reference.name}, ${chosen.label}`;
  const asks = [
    figureAsk(s.gse, s.title, `What do the leading genes in ${plural(chosen.label)} have in common?`, `In ${sayContrast(c)}, these genes lead the differences in ${plural(chosen.label)}: higher ${top.up.slice(0, 10).map(name).join(", ") || "none"}; lower ${top.down.slice(0, 10).map(name).join(", ") || "none"}.\n\nGroup them by pathway or function, say which groups are well supported and which rest on one gene, and check the leading ones in other studies of the atlas. ${RULE}`, href ? new URL(href, window.location.origin).href : window.location.href),
    ...studyAsks({ gse: s.gse, title: s.title, organism: "", tissue: "", samples: s.samples.length }, c).slice(0, 3),
  ];
  return (
    <FigureCard
      title={title}
      genes={genes}
      cap={
        volcano
          ? "Every tested gene. Right is higher in the group under study, up is stronger evidence. Colored genes pass a 5% false discovery rate."
          : tested
            ? `The ${n} genes with the strongest evidence in each direction, with 95% intervals. Filled marks pass a 5% false discovery rate; open marks do not.`
            : `The ${n} largest differences in each direction, shown as measured. ${whyNot(v)}`
      }
      meta={`Unit: ${unit}${v.units.paired ? ", paired" : ""} · ${sides(e.n)} · ${tested ? "limma-trend" : "mean log2 differences"} on per-${unit} sums · ${fmtInt(e.keep.length)} genes ${tested ? "tested" : "compared"}`}
      name={`${s.gse}_${chosen.label.replace(/\W+/g, "_")}_${c.id}`}
      table={() => csv([["gene", "ensembl_id", "log2_fold_change", "ci95_half_width", "mean_log2_cpm", "t", "p", "q"], ...Array.from(e.keep, (g, i) => [s.x!.genes.symbols[g], s.x!.genes.ids[g], e.lfc[i], e.half[i], e.ave[i], e.t[i], e.p[i], e.q[i]] as (string | number)[])])}
      asks={asks}
      href={href}
    >
      <div ref={box}>
        {volcano ? (
          <Volcano genes={name} lfc={e.lfc} p={e.p} q={e.q} width={width} height={width < 520 ? 400 : 560} test={c.test.name} reference={c.reference.name} labels={[...top.up.slice(0, 7), ...top.down.slice(0, 7)].filter((i) => e.q[i] < FDR)} selected={gene} onPick={onGene} label={`Volcano plot, ${said}. ${title}`} />
        ) : (
          <RankedEffects up={rowsOf(s, e, top.up)} down={rowsOf(s, e, top.down)} width={width} test={c.test.name} reference={c.reference.name} selected={gene} onPick={onGene} label={`Ranked genes, ${said}. ${title}`} />
        )}
      </div>
    </FigureCard>
  );
}

/** One gene in every cell type, a dot per unit. */
export function GeneFigure({ s, v, gene, onType, href, hint }: { s: Study; v: Comparison; gene: string; onType: (id: string) => void; href?: string; hint?: ReactNode }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const at = s.x!.genes.find(gene);
  const [x] = useGenes(s, [at]);
  const { c, chosen } = v;
  const rows = useMemo(() => {
    if (!x || !s.groups) return null;
    const two = [v.units.units.filter((u) => u.side === 0), v.units.units.filter((u) => u.side === 1)];
    const shown = [...v.types.filter((t) => t.status !== "few"), ...v.types.filter((t) => t.status === "few")].slice(0, 8);
    const list = chosen && !shown.some((t) => t.node === chosen.node) ? [chosen, ...shown] : shown;
    return list.map((t) => {
      const values = two.map((us) => geneValues(s.groups!, x, t.node, us.map((u) => u.gsms)));
      return { t, values, names: two.map((us) => us.map((u) => u.id)), means: values.map(meanOf) };
    }).filter((r) => r.values.flat().some((y) => y.cpm !== null));
  }, [x, s.groups, v.types, v.units, chosen]);
  if (at < 0) return <p className="note"><Genes text={gene} genes={[gene]} /> is not in this study's gene reference.</p>;
  if (!rows) return <div className="shim tall" aria-busy="true" aria-label={`Loading ${gene}`} />;
  const main = rows.find((r) => r.t.node === chosen?.node) ?? rows[0];
  // a trace in this cell type of a gene another one makes in bulk is often RNA that leaked into the droplets
  const most = (r: (typeof rows)[number]) => Math.max(0, ...r.means.flatMap((m) => (m ? [m.mean] : [])));
  const source = main && rows.reduce((a, r) => (most(r) > most(a) ? r : a));
  const leak = source && source !== main && most(source) - most(main) > Math.log2(20) && Math.max(...main.means.map((m) => m?.share ?? 0)) < 0.2 ? source.t.label : null;
  const unit = v.units.kind;
  const names = { test: c.test.name, reference: c.reference.name, unit, type: main?.t.label ?? "" };
  const title = main ? geneTitle(gene, main.values[1].map((y) => y.cpm), main.values[0].map((y) => y.cpm), names) : `${gene}: too few cells to show`;
  const link = href ? new URL(href, window.location.origin).href : window.location.href;
  return (
    <FigureCard
      title={title}
      genes={[gene]}
      cap={<>Expression of <i>{gene}</i> summed per {unit} within each cell type. The chosen cell type is shaded.</>}
      meta={`Unit: ${unit} · ${count(v.units.units.filter((u) => u.side === 1).length, unit)} ${c.test.name}, ${v.units.units.filter((u) => u.side === 0).length} ${c.reference.name} · counts per million of the ${unit}'s cells of that type · ${unit}s with fewer than ${MIN_CELLS} cells are left out`}
      name={`${s.gse}_${gene}`}
      table={() => csv([["gene", "cell_type", "group", unit, "cells", "counts_per_million", "share_expressing"], ...rows.flatMap((r) => r.values.flatMap((vs, k) => vs.map((y, j) => [gene, r.t.label, k ? c.test.name : c.reference.name, r.names[k][j], y.cells, y.cpm, y.share] as (string | number | null)[])))])}
      asks={[figureAsk(s.gse, s.title, `Does ${gene} change the same way in other studies?`, `In ${sayContrast(c)}, I am looking at ${gene} in ${plural(names.type)}.\n\nSearch the atlas for other studies with the same comparison or tissue and check whether ${gene} changes in the same direction in the same cell type. List each study with its units per group. ${RULE}`, link)]}
      href={href}
    >
      <div ref={box}>
        <Strips
          rows={rows.map((r) => ({ key: r.t.id, label: r.t.label, values: r.values.map((vs, k) => vs.map((y, j) => ({ v: y.cpm, name: r.names[k][j] }))), share: r.means.map((m) => m?.share ?? null) }))}
          groups={[{ name: c.reference.name, level: 0 }, { name: c.test.name, level: 1 }]}
          reference
          width={width}
          scale="log1p"
          title="counts per million, log scale"
          unit={unit}
          empty={`fewer than ${MIN_CELLS} cells in each ${unit}`}
          rightTitle="cells expressing"
          selected={main?.t.id}
          onPick={onType}
          label={`${title}. ${gene} by cell type.`}
        />
      </div>
      {leak && <p className="note"><b>Read with care.</b> {plural(leak)[0].toUpperCase() + plural(leak).slice(1)} carry far more <i>{gene}</i>. A trace in {plural(names.type)} can be RNA that leaked from them.</p>}
      {hint && <p className="hint">{hint}</p>}
    </FigureCard>
  );
}
