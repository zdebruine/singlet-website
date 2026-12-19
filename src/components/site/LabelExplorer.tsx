/**
 * Every label the atlas assigns, one at a time: what it is, how it is assigned, how it is measured and the headline number.
 * Used on /docs/labels and, compact, in the home page's third pillar. Real numbers only: measured checks come from
 * src/lib/site-facts.ts (each with its source), coverage comes live from /api/cells/fields. A label with no measured check
 * says so.
 */
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { cellShare, useCellFields, type CellFieldInfo } from "@/lib/cell-fields";
import { LABEL_AGREEMENT, LABEL_CHECKS, SEX_CELL_LINE_TEXT, SEX_CHECK } from "@/lib/site-facts";
import { cn } from "@/lib/utils";

type Fields = CellFieldInfo[] | undefined;
interface Bar {
  label: string;
  /** 0 to 1; null while loading. */
  value: number | null;
  ours?: boolean;
}
interface Figure {
  value: string;
  caption: string;
  bars?: Bar[];
}
export interface LabelInfo {
  id: string;
  name: string;
  group: "reads" | "geo";
  preview?: boolean;
  what: string;
  how: string;
  measure: string;
  figure: (f: Fields) => Figure;
  more?: { to: string; label: string };
}

const pct = (v: number | null, digits = 0) => (v == null ? "…" : `${(v * 100).toFixed(digits)}%`);
const num = (s: string) => Number(s);

const DEPTHS: [string, string][] = [
  ["Compartment", LABEL_AGREEMENT.compartment],
  ["Lineage", LABEL_AGREEMENT.lineage],
  ["Cell type", LABEL_AGREEMENT.cellType],
  ["Subtype", LABEL_AGREEMENT.subtype],
];
const CELL_TYPE_HOW = "Called from each cell's expression by a marker-guided labeler, as Cell Ontology terms.";
const CELL_TYPE_MEASURE = "Agreement with the authors' own labels in 16 studies, measured once on an earlier release.";

function depth(name: string, what: string, preview?: boolean): LabelInfo {
  const v = DEPTHS.find(([k]) => k === name)![1];
  return {
    id: name.toLowerCase().replace(/ /g, "-"),
    name,
    group: "reads",
    preview,
    what,
    how: CELL_TYPE_HOW,
    measure: preview ? `${CELL_TYPE_MEASURE} A preview: check it against your own markers.` : CELL_TYPE_MEASURE,
    figure: () => ({
      value: pct(num(v)),
      caption: "agree with the authors' labels",
      bars: DEPTHS.map(([k, d]) => ({ label: k, value: num(d), ours: k === name })),
    }),
    more: { to: "/benchmarking#annotations", label: "How it was measured" },
  };
}

/** A sample fact: mapped from the sample's own GEO fields; what is measured is how many cells carry it. */
function fact(id: string, name: string, field: string, what: string, vocab: string): LabelInfo {
  return {
    id,
    name,
    group: "geo",
    what,
    how: `Read from the sample's own GEO record${vocab ? ` and mapped to ${vocab}` : ""}. Every cell of the sample carries it.`,
    measure: "Coverage: the share of cells whose record states it. The mapping itself has not been benchmarked.",
    figure: (f) => {
      const v = cellShare(f, field);
      return { value: pct(v), caption: "of cells carry it", bars: [{ label: "Cells with a value", value: v, ours: true }] };
    },
  };
}

export const LABELS: LabelInfo[] = [
  depth("Compartment", "The broadest class of cell, such as immune or epithelial."),
  depth("Lineage", "A family of cells, such as T cell, B cell or myeloid cell."),
  depth("Cell type", "A specific type, such as CD8-positive T cell.", true),
  depth("Subtype", "Finer still, such as effector memory CD8-positive T cell.", true),
  {
    id: "sex",
    name: "Sex",
    group: "reads",
    what: "Chromosomal sex of each cell: female or male.",
    how: "From XIST against chrY gene expression, pooled per donor.",
    measure: `Compared with the donor sex GEO records, on ${SEX_CHECK.samples.toLocaleString("en-US")} samples that have both. ${SEX_CELL_LINE_TEXT}`,
    figure: (f) => ({
      value: LABEL_AGREEMENT.sexWithGeo,
      caption: "of samples match the sex in GEO",
      bars: [
        { label: "Cells with a sex call", value: cellShare(f, "sex") ?? num(LABEL_AGREEMENT.sexCalled) / 100, ours: true },
        { label: "Cells whose sex GEO records", value: cellShare(f, "donor_sex") ?? num(LABEL_AGREEMENT.sexInGeo) / 100 },
      ],
    }),
    more: { to: "/benchmarking/chromosomal-sex", label: "Benchmark" },
  },
  {
    id: "ancestry",
    name: "Ancestry",
    group: "reads",
    what: "Continental genetic ancestry (HANCESTRO), for human donors.",
    how: "From inherited variants in the reads, compared with 1000 Genomes reference panels.",
    measure: "Coverage: the share of cells with an ancestry call. Accuracy has not yet been benchmarked on single-cell donors.",
    figure: (f) => ({
      value: pct(cellShare(f, "ancestry")),
      caption: "of cells have an ancestry call",
      bars: [
        { label: "Cells with an ancestry call", value: cellShare(f, "ancestry"), ours: true },
        { label: "Cells whose ancestry GEO records", value: cellShare(f, "donor_ancestry") },
      ],
    }),
  },
  {
    id: "cells",
    name: "Cells and QC",
    group: "reads",
    what: "Which barcodes are cells, with molecules, genes and mitochondrial reads per cell.",
    how: "A knee call on molecules per barcode, with an EmptyDrops-style test against empty droplets alongside.",
    measure: `Recall and precision against published cell lists, on ${LABEL_CHECKS.cellsDatasets} reference datasets.`,
    figure: () => ({
      value: `${Math.round(LABEL_CHECKS.cellsRecall[0] * 100)}–${pct(LABEL_CHECKS.cellsRecall[1])}`,
      caption: "of known cells recovered",
      bars: [
        { label: "Recall, lowest dataset", value: LABEL_CHECKS.cellsRecall[0], ours: true },
        { label: "Precision, lowest dataset", value: LABEL_CHECKS.cellsPrecision[0], ours: true },
      ],
    }),
    more: { to: "/benchmarking/cell-calling", label: "Benchmark" },
  },
  fact("tissue", "Tissue", "tissue", "The organ or tissue sampled, such as lung or blood.", "UBERON"),
  fact("organ", "Organ", "tissue_general", "The organ the tissue belongs to, such as lung for a bronchus.", "an UBERON organ slim"),
  fact("sample-source", "Sample source", "sample_source", "Tissue, xenograft, primary cell culture, organoid, cell line or stem cell line.", "one closed list"),
  fact("disease", "Disease", "disease", "The donor's disease, or normal for a healthy donor.", "MONDO"),
  fact("donor-status", "Donor status", "donor_status", "Healthy or diseased, from the disease term.", ""),
  fact("cell-line", "Cell line", "cell_line", "The named cell line, such as K-562.", "Cellosaurus"),
  fact("tumor", "Tumor sample", "tumor_sample_type", "Tumor, primary, metastatic, recurrent or adjacent normal.", "the GDC terms"),
  fact("stage", "Stage", "development_stage", "Developmental stage, such as adult or fetal.", "HsapDv or MmusDv"),
  fact("age", "Age", "age_years", "Donor age, in years.", ""),
  fact("treatment", "Treatment", "perturbation", "Treated, genetically perturbed or control.", ""),
  fact("perturbation-agent", "Perturbation agent", "perturbation_agent", "The drug, gene or other agent applied, one row per agent with dose and time.", "ChEBI, Ensembl and UO"),
  fact("sorted", "Sorted cells", "sorted_cell_type", "The population the authors sorted or enriched, such as PBMC.", "Cell Ontology"),
];

const GROUPS: [LabelInfo["group"], string][] = [
  ["reads", "From each cell's reads"],
  ["geo", "From each sample's GEO record"],
];

function Bars({ bars }: { bars: Bar[] }) {
  return (
    <div className="space-y-3 lx-bars">
      {bars.map((b) => (
        <div key={b.label}>
          <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
            <span className={cn(!b.ours && "text-muted-foreground")}>{b.label}</span>
            <span className="font-semibold tabular">{pct(b.value)}</span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-[var(--bar-track)] lx-bar">
            <div
              className={cn("h-2 rounded-full transition-[width] duration-300", b.ours ? "bg-[var(--tile-lit)] ours" : "bg-[var(--tile-3)]")}
              style={{ width: b.value == null ? 0 : `${Math.max(1, b.value * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function LabelExplorer({ compact, className }: { compact?: boolean; className?: string }) {
  const fields = useCellFields();
  const [id, setId] = useState(LABELS[0].id);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const uid = useId();
  const label = LABELS.find((l) => l.id === id) ?? LABELS[0];
  const fig = label.figure(fields);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = LABELS.length;
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    setId(LABELS[to].id);
    tabs.current[to]?.focus();
  };

  return (
    <div className={cn("site-card scroll-mt-20 lx", compact ? "p-5" : "p-5 md:p-7", className)}>
      <div role="tablist" aria-label="Labels" aria-orientation="horizontal" className="space-y-3">
        {GROUPS.map(([g, title]) => (
          <div key={g} role="presentation" className="lx-g">
            <div aria-hidden="true" className="mb-1.5 text-[12px] text-muted-foreground lx-gt">
              {title}
            </div>
            <div role="presentation" className="flex flex-wrap gap-1.5 lx-tabs">
              {LABELS.map((l, i) =>
                l.group !== g ? null : (
                  <button
                    key={l.id}
                    ref={(el) => (tabs.current[i] = el)}
                    type="button"
                    role="tab"
                    id={`${uid}-tab-${l.id}`}
                    aria-selected={l.id === id}
                    aria-controls={`${uid}-panel`}
                    tabIndex={l.id === id ? 0 : -1}
                    onClick={() => setId(l.id)}
                    onKeyDown={(e) => onKey(e, i)}
                    className={cn(
                      "lx-tab inline-flex h-8 items-center rounded-full px-3 text-[13.5px] whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tile-lit)]",
                      l.id === id ? "bg-[var(--bar-strong)] text-primary-foreground" : "bg-[var(--bar-track)] text-foreground hover:bg-[var(--tile-3)]",
                    )}
                  >
                    {l.name}
                  </button>
                ),
              )}
            </div>
          </div>
        ))}
      </div>

      <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${label.id}`} className="mt-5 border-t pt-5 site-hair lx-panel">
        <div className={cn("grid gap-5", !compact && "sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] sm:gap-8")}>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className={cn("lx-fig font-semibold leading-none tracking-[-0.02em] tabular", compact ? "text-[34px]" : "text-[44px]")} data-testid="label-figure">
                {fig.value}
              </span>
              {label.preview && <span className="lx-pre rounded-full bg-[var(--bar-track)] px-2 py-0.5 text-[12px] text-muted-foreground">preview</span>}
            </div>
            <div className="mt-2 text-[14px] text-muted-foreground lx-cap">{fig.caption}</div>
            {fig.bars && <div className="mt-4">{<Bars bars={fig.bars} />}</div>}
          </div>
          <div className="min-w-0">
            <dl className="m-0 space-y-2.5 text-[14.5px] leading-snug lx-dl">
              {(
                [
                  ["What", label.what],
                  ["How", label.how],
                  ["Measured by", label.measure],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-[12px] font-medium uppercase tracking-[0.06em] lp-accent">{k}</dt>
                  <dd className="m-0">{v}</dd>
                </div>
              ))}
            </dl>
            {/* outside the list: a definition list holds only terms and their definitions */}
            {label.more && !compact && (
              <p className="m-0 mt-2.5 lx-more">
                <Link to={label.more.to} className="lp-link text-[14px]">
                  {label.more.label} <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
