/**
 * Narrowing the study list. One line of field names; a field opens in place and offers the values it has under what is
 * already chosen, most studies first. Nothing is listed until it is asked for, so the line stays one line however many
 * fields the catalog gains: a new field is one more entry in `fields` below.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtInt, organismLabel } from "@/lib/catalog-display";
import type { AppliedFilters, FacetOption, FacetsResponse, Level } from "@/integrations/api/types";
import type { MultiField } from "./browse-state";

const SHOWN_AT_FIRST = 14;

type Step = { value: number | null; label: string };
const MIN_CELLS: Step[] = [
  { value: null, label: "Any" },
  { value: 10_000, label: "10K or more" },
  { value: 50_000, label: "50K or more" },
  { value: 100_000, label: "100K or more" },
  { value: 500_000, label: "500K or more" },
  { value: 1_000_000, label: "1M or more" },
];
const FILE_SAMPLES: Step[] = [
  { value: null, label: "Any" },
  { value: 10, label: "10 or more" },
  { value: 25, label: "25 or more" },
  { value: 50, label: "50 or more" },
  { value: 100, label: "100 or more" },
];
const FILE_CELLS: Step[] = [
  { value: null, label: "Any" },
  { value: 10_000, label: "10K or more" },
  { value: 100_000, label: "100K or more" },
  { value: 1_000_000, label: "1M or more" },
];
const FILE_SIZE: Step[] = [
  { value: null, label: "Any" },
  { value: 1_073_741_824, label: "1 GB or less" },
  { value: 5_368_709_120, label: "5 GB or less" },
  { value: 10_737_418_240, label: "10 GB or less" },
];

interface Props {
  facets: FacetsResponse | undefined;
  loading: boolean;
  level: Level;
  /** Filters currently in force (the visitor's own, or as the search read the question). */
  current: AppliedFilters;
  onToggle: (field: MultiField, value: string) => void;
  onMode: (field: MultiField, mode: "any" | "all") => void;
  onAddCellType: (value: string) => void;
  onMinCells: (n: number | null) => void;
  onYear: (min: number | null, max: number | null) => void;
  onBundle: (only: boolean) => void;
  onFileSamples: (n: number | null) => void;
  onFileCells: (n: number | null) => void;
  onFileSize: (n: number | null) => void;
  onBoolean: (field: "has_pubmed" | "has_conditions", value: boolean | null) => void;
  /** The signed-in visitor's saved libraries, offered as one more field when there are any. */
  library?: ReactNode;
  /** Shown at the end of the line (the signed-in visitor's private studies). */
  trailing?: ReactNode;
  className?: string;
}

const SAYS_NOTHING = /^(other|unknown|unspecified|not recorded|n\/a)\b/i;

/** Chosen values first (even when nothing matches them any more), then the rest by count; "Other" and "Unknown" last. */
function orderOptions(options: FacetOption[], selected: string[]): FacetOption[] {
  const byValue = new Map(options.map((o) => [o.value, o]));
  const out: FacetOption[] = [];
  for (const v of selected) out.push(byValue.get(v) ?? { value: v, count: 0 });
  const rest = options.filter((o) => !selected.includes(o.value) && o.count > 0);
  out.push(...rest.filter((o) => !SAYS_NOTHING.test(o.label ?? o.value)), ...rest.filter((o) => SAYS_NOTHING.test(o.label ?? o.value)));
  return out;
}

const NOTE = "text-[14px] text-muted-foreground";
const FIELD = "h-8 rounded-full bg-[var(--bar-track)] px-3 text-[13.5px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]";

function Values({
  field,
  name,
  options,
  selected,
  onToggle,
  labelFn,
  loading,
}: {
  field: MultiField;
  name: string;
  options: FacetOption[];
  selected: string[];
  onToggle: (field: MultiField, value: string) => void;
  labelFn?: (o: FacetOption) => string;
  loading: boolean;
}) {
  const [all, setAll] = useState(false);
  const [find, setFind] = useState("");
  const ordered = useMemo(() => orderOptions(options, selected), [options, selected]);
  const label = (o: FacetOption) => (labelFn ? labelFn(o) : (o.label ?? o.value));
  const needle = find.trim().toLowerCase();
  const matching = needle ? ordered.filter((o) => label(o).toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle)) : ordered;
  const visible = all || needle ? matching : matching.slice(0, SHOWN_AT_FIRST);
  const hidden = matching.length - visible.length;

  if (!options.length && loading) return <p className={NOTE}>Loading…</p>;
  if (!ordered.length) return <p className={NOTE}>Nothing left to choose under what is already picked.</p>;

  return (
    <div>
      {all && ordered.length > SHOWN_AT_FIRST && (
        <input type="text" autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find in ${fmtInt(ordered.length)}`} aria-label={`Find a value of ${name}`} className={cn(FIELD, "mb-3 w-[220px]")} />
      )}
      <ul className="flex flex-wrap gap-2">
        {visible.map((o) => {
          const on = selected.includes(o.value);
          return (
            <li key={o.value}>
              <button type="button" className="lp-pill" aria-pressed={on} onClick={() => onToggle(field, o.value)} title={o.value}>
                <span className="max-w-[260px] truncate">{label(o)}</span>
                <span className={cn("tabular", !on && "text-muted-foreground")}>{fmtInt(o.count)}</span>
              </button>
            </li>
          );
        })}
        {!needle && (hidden > 0 || all) && (
          <li>
            <button type="button" className="lp-link h-8 px-1 text-[14px]" onClick={() => setAll(!all)}>
              {all ? "Fewer" : `${fmtInt(hidden)} more`}
            </button>
          </li>
        )}
      </ul>
      {needle && !matching.length && <p className={cn(NOTE, "mt-2")}>No value matches that.</p>}
    </div>
  );
}

/** One choice from a short ladder, as pills. */
function Steps({ name, steps, value, onPick }: { name: string; steps: Step[]; value: number | null; onPick: (n: number | null) => void }) {
  return (
    <ul className="flex flex-wrap gap-2" role="group" aria-label={name}>
      {steps.map((s) => (
        <li key={s.label}>
          <button type="button" className="lp-pill tabular" aria-pressed={(value ?? null) === s.value} onClick={() => onPick(s.value)}>
            {s.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Row({ name, first, children }: { name: string; first?: boolean; children: ReactNode }) {
  return (
    <div className={cn("grid gap-x-6 gap-y-2 py-3.5 sm:grid-cols-[170px_1fr] lp-hair", !first && "border-t")}>
      <dt className="pt-1 text-[15px] text-muted-foreground">{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function AddCellType({ onAdd }: { onAdd: (v: string) => void }) {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = text.trim().toLowerCase();
    if (!v) return;
    onAdd(v);
    setText("");
  };
  return (
    <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <label htmlFor="narrow-cell-type" className="sr-only">
        Add a cell type in words
      </label>
      <span className="lp-pill !pl-2.5 !pr-1 focus-within:ring-2 focus-within:ring-[var(--ring)]">
        <Plus size={14} className="text-muted-foreground" aria-hidden="true" />
        <input id="narrow-cell-type" type="text" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="another, such as microglia" className="h-8 w-[210px] bg-transparent text-[13.5px] placeholder:text-muted-foreground focus:outline-none" />
      </span>
      <span className={NOTE}>Matched against what each sample says about its cells.</span>
    </form>
  );
}

export function Narrow({ facets, loading, level, current, onToggle, onMode, onAddCellType, onMinCells, onYear, onBundle, onFileSamples, onFileCells, onFileSize, onBoolean, library, trailing, className }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const one = level === "gse" ? "study" : "sample";

  const years = useMemo(() => {
    const ys = (facets?.year ?? []).map((y) => Number(y.value)).filter((n) => Number.isFinite(n));
    for (const y of [current.year_min, current.year_max]) if (y != null) ys.push(y);
    if (!ys.length) return [] as number[];
    const out: number[] = [];
    for (let y = Math.min(...ys); y <= Math.max(...ys); y++) out.push(y);
    return out;
  }, [facets, current.year_min, current.year_max]);

  const mode = (field: MultiField, selected: string[]) =>
    selected.length > 1 ? (
      <p className={cn(NOTE, "mb-3 flex flex-wrap items-center gap-x-4")} role="group" aria-label="How the chosen values combine">
        A {one} must have
        {(["any", "all"] as const).map((m) => (
          <button key={m} type="button" className="lp-tool" aria-pressed={(current.match_mode[field] ?? "any") === m} onClick={() => onMode(field, m)}>
            {m === "any" ? "any of them" : "all of them"}
          </button>
        ))}
      </p>
    ) : null;

  const values = (field: MultiField, name: string, labelFn?: (o: FacetOption) => string) => (
    <>
      {mode(field, current[field])}
      <Values field={field} name={name} options={facets?.[field] ?? []} selected={current[field]} onToggle={onToggle} labelFn={labelFn} loading={loading} />
    </>
  );

  const set = (n: number | null | undefined) => (n != null ? 1 : 0);
  const withoutFiles = current.has_bundle === false;
  const fields: { key: string; name: string; chosen: number; panel: () => ReactNode }[] = [
    { key: "organism", name: "Organism", chosen: current.organism.length, panel: () => values("organism", "organism", (o) => o.label ?? organismLabel(o.value)) },
    { key: "tissue_group", name: "Tissue", chosen: current.tissue_group.length, panel: () => values("tissue_group", "tissue") },
    { key: "disease_group", name: "Disease", chosen: current.disease_group.length, panel: () => values("disease_group", "disease") },
    { key: "assay_family", name: "Assay", chosen: current.assay_family.length, panel: () => values("assay_family", "assay") },
    {
      key: "cell_type",
      name: "Cell type",
      chosen: current.cell_type.length,
      panel: () => (
        <>
          {values("cell_type", "cell type")}
          <AddCellType onAdd={onAddCellType} />
        </>
      ),
    },
    {
      key: "year",
      name: "Year",
      chosen: set(current.year_min) + set(current.year_max),
      panel: () =>
        years.length ? (
          <p className={cn(NOTE, "flex flex-wrap items-center gap-x-3 gap-y-2")}>
            <label className="inline-flex items-center gap-2">
              From
              <select className="lp-select tabular" value={current.year_min ?? ""} onChange={(e) => onYear(e.target.value ? Number(e.target.value) : null, current.year_max)}>
                <option value="">any year</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2">
              to
              <select className="lp-select tabular" value={current.year_max ?? ""} onChange={(e) => onYear(current.year_min, e.target.value ? Number(e.target.value) : null)}>
                <option value="">any year</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          </p>
        ) : (
          <p className={NOTE}>{loading && !facets ? "Loading…" : "Too few of these studies carry a submission year to narrow by it."}</p>
        ),
    },
    {
      key: "size",
      name: "Size",
      chosen: set(current.min_cells) + set(current.min_file_samples) + set(current.min_file_cells) + set(current.max_file_bytes),
      panel: () => (
        <dl>
          <Row name={`Cells per ${one}`} first>
            <Steps name={`Cells per ${one}`} steps={MIN_CELLS} value={current.min_cells} onPick={onMinCells} />
          </Row>
          {level === "gse" && (
            <>
              <Row name="Samples in its files">
                <Steps name="Samples in its files" steps={FILE_SAMPLES} value={current.min_file_samples} onPick={onFileSamples} />
              </Row>
              <Row name="Cells in its files">
                <Steps name="Cells in its files" steps={FILE_CELLS} value={current.min_file_cells} onPick={onFileCells} />
              </Row>
              <Row name="Download size">
                <Steps name="Download size" steps={FILE_SIZE} value={current.max_file_bytes} onPick={onFileSize} />
              </Row>
            </>
          )}
        </dl>
      ),
    },
    {
      key: "more",
      name: "More",
      chosen: current.reference_build.length + current.protocol.length + (current.has_pubmed ? 1 : 0) + (current.has_conditions ? 1 : 0) + (withoutFiles ? 1 : 0),
      panel: () => (
        <dl>
          {level === "gse" && (
            <>
              <Row name="Protocol" first>
                {values("protocol", "protocol")}
              </Row>
              <Row name="Reference genome">{values("reference_build", "reference genome")}</Row>
              <Row name="Only studies with">
                <ul className="flex flex-wrap gap-2">
                  <li>
                    <button type="button" className="lp-pill" aria-pressed={current.has_pubmed === true} onClick={() => onBoolean("has_pubmed", current.has_pubmed === true ? null : true)}>
                      a publication
                    </button>
                  </li>
                  <li>
                    <button type="button" className="lp-pill" aria-pressed={current.has_conditions === true} onClick={() => onBoolean("has_conditions", current.has_conditions === true ? null : true)}>
                      recorded conditions
                    </button>
                  </li>
                </ul>
              </Row>
            </>
          )}
          <Row name="Also list" first={level !== "gse"}>
            <button type="button" className="lp-pill" aria-pressed={withoutFiles} onClick={() => onBundle(withoutFiles)}>
              {level === "gse" ? "studies with no files yet" : "samples of studies with no files yet"}
            </button>
          </Row>
        </dl>
      ),
    },
    ...(library ? [{ key: "library", name: "Your libraries", chosen: 0, panel: () => <div className="max-w-[420px]">{library}</div> }] : []),
  ];
  const shown = fields.find((f) => f.key === open);

  return (
    <section aria-label="Narrow the list" aria-busy={loading || undefined} className={className}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[15px] text-muted-foreground">Narrow by</span>
        {fields.map((f) => (
          <button key={f.key} type="button" className="lp-pill" aria-expanded={open === f.key} aria-controls="narrow-panel" onClick={() => setOpen(open === f.key ? null : f.key)}>
            {f.name}
            {f.chosen > 0 && <span className="font-semibold tabular">{f.chosen}</span>}
            <ChevronDown size={14} className={cn("text-muted-foreground transition-transform", open === f.key && "rotate-180")} aria-hidden="true" />
          </button>
        ))}
        {trailing}
      </div>
      <div id="narrow-panel" role={shown ? "region" : undefined} aria-label={shown ? `Narrow by ${shown.name.toLowerCase()}` : undefined} className={cn(shown && "mt-4")}>
        {shown?.panel()}
      </div>
    </section>
  );
}

export default Narrow;
