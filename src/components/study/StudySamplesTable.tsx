import { Fragment, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronRight, Copy } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import {
  FLAGGED_CELLS_LABEL,
  failureDetail,
  failureLabel,
  fmtBytes,
  fmtInt,
  fmtPct,
  fmtPctPoints,
  isFailed,
  isProcessed,
  protocolLabel,
} from "@/lib/catalog-display";
import { conditionPairs } from "@/components/browse/SampleTable";
import type { GsmRow, SampleQc } from "@/integrations/api/types";
import type { ConditionFilter } from "./ConditionsPanel";

type SortCol = "gsm_id" | "status" | "n_cells" | "n_cells_called" | "mapping_rate" | "median_genes" | "assay" | "tissue" | "n_input_reads" | "seq_saturation";

const INITIAL_ROWS = 150;

interface Props {
  gseId: string;
  studyTitle: string | null;
  samples: GsmRow[];
  highlightGsm: string | null;
  condition: ConditionFilter | null;
  onClearCondition: () => void;
  /** Per-sample QC read straight from the published file, keyed by gsm_id (upper-cased). */
  qcByGsm?: Record<string, SampleQc>;
}

function gsmNumber(id: string): number {
  const n = parseInt(id.replace(/^GSM/i, ""), 10);
  return isNaN(n) ? 0 : n;
}

/** Columns of words, which sort A to Z first; the rest are numbers, which sort largest first. */
const isText = (c: SortCol) => c === "gsm_id" || c === "status" || c === "assay" || c === "tissue";

const tissueOf = (s: GsmRow) => [s.tissue ?? s.characteristics?.tissue ?? s.tissue_group, s.cell_type].filter(Boolean).join(" · ").toLowerCase();

function statusRank(s: GsmRow): number {
  if (s.status === "DONE") return 0;
  if (s.status === "DONE_QC_WARN") return 1;
  if (s.status === "FAIL") return 2;
  if (s.status === "HARD_FAIL") return 3;
  return 4;
}

/** Reads, with the pipeline's 30M subsampling cap marked. */
function Reads({ n }: { n: number }) {
  if (n === 30_000_000)
    return <span className="tabular" title="Input hit the pipeline's 30,000,000-read cap; the sample was subsampled to 30M reads for processing">30.0M (capped)</span>;
  return <span className="tabular">{fmtInt(n)}</span>;
}

/** Fields the pipeline never computed are 0/null — show a dash, never "0.0%". */
function NotComputed({ v }: { v: number | null | undefined }) {
  if (!v) return <span className="faint" title="not computed by this pipeline version">—</span>;
  return <span className="tabular">{fmtPct(v)}</span>;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        })
      }
      className="cpy"
      aria-label={label}
      title={label}
    >
      {copied ? <Check size={11} className="text-primary" /> : <Copy size={11} />}
    </button>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The other samples that hold this sample's library, linked; the first is the one counted unless this sample is. */
function SameLibraryNote({ s, gseId }: { s: GsmRow; gseId: string }) {
  const others = s.same_library ?? [];
  const first = others[0];
  const here = first.gse_id === gseId;
  return (
    <div className="sub" title="The same library, found by its shared cell barcodes. It is counted once across the atlas.">
      same library as{" "}
      <Link to={`/study/${first.gse_id}#${first.gsm_id}`} onClick={(e) => e.stopPropagation()} className="u">
        {first.gsm_id}
        {here ? "" : ` in ${first.gse_id}`}
      </Link>
      {others.length > 1 && ` +${others.length - 1}`}
    </div>
  );
}

function ExpandedRow({ s, gseId, studyTitle, colSpan, qc }: { s: GsmRow; gseId: string; studyTitle: string | null; colSpan: number; qc?: SampleQc }) {
  const ch = s.characteristics ?? {};
  const chEntries = Object.entries(ch);
  const ownTitle = s.title && s.title.trim() !== (studyTitle ?? "").trim() ? s.title : null;
  const processed = isProcessed(s.status);
  const hasQc = s.mapping_rate != null || s.median_genes != null || s.median_umis != null || s.mt_pct != null;
  const py = `adata[adata.obs["gsm_id"] == "${s.gsm_id}"]`;
  const r = `sce[, sce$gsm_id == "${s.gsm_id}"]`;
  // No per-sample "pipeline" version here. The catalog's gsm.singlet_version is
  // the catalog schema number ("v0.9.0" on every row), and the file's
  // summary.json version is the aligner binary's self-report ("0.3.0"); neither
  // is the release that packed the file. That one (the manifest's
  // singlet_version) is shown once for the whole study, next to the download.

  return (
    <tr className="xrow" id={`${s.gsm_id}-details`}>
      <td colSpan={colSpan}>
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <div>
              <h4>GEO characteristics</h4>
              {chEntries.length ? (
                <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
                  {chEntries.map(([k, v]) => (
                    <Fragment key={k}>
                      <dt className="text-muted-foreground whitespace-nowrap">{k}</dt>
                      <dd className="text-foreground break-words">{v || "—"}</dd>
                    </Fragment>
                  ))}
                </dl>
              ) : (
                <p className="text-[13px] text-muted-foreground">None recorded on GEO.</p>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Detail label="Source">{s.source ?? "—"}</Detail>
              {ownTitle && <Detail label="Sample title">{ownTitle}</Detail>}
              <Detail label="Assay">{s.assay_family ?? protocolLabel(s.protocol)}{s.protocol && s.assay_family ? <span className="text-muted-foreground"> · {protocolLabel(s.protocol)}</span> : null}</Detail>
              {s.modality && <Detail label="Modality">{s.modality}</Detail>}
              {s.sex && <Detail label="Sex">{s.sex}</Detail>}
              {s.donor_id && <Detail label="Donor">{s.donor_id}</Detail>}
              {s.disease && <Detail label="Disease">{s.disease}</Detail>}
              {!!s.same_library?.length && (
                <Detail label="Same library as">
                  {s.same_library.map((o, i) => (
                    <Fragment key={o.gsm_id}>
                      {i > 0 && ", "}
                      <Link to={`/study/${o.gse_id}#${o.gsm_id}`} className="u">{o.gsm_id}</Link>
                      {o.gse_id !== gseId && ` (${o.gse_id})`}
                      {o.counted && " counted"}
                    </Fragment>
                  ))}
                </Detail>
              )}
            </dl>
          </div>

          <div className="min-w-0 space-y-4">
            <div>
              <h4>Processing</h4>
              {isFailed(s.status) ? (
                <div className="warning-surface px-3 py-2 text-[13px]">
                  <p className="font-medium">{failureLabel(s.failure_category)}</p>
                  <p className="mt-0.5 text-warning/90">{s.failure_detail || failureDetail(s.failure_category) || "This sample did not complete the pipeline and is not in the file."}</p>
                </div>
              ) : hasQc ? (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                  <Detail label="Cells">
                    {s.suspect_cells ? <span className="flag font-sans">{FLAGGED_CELLS_LABEL}</span> : <span className="tabular">{fmtInt(s.n_cells)}</span>}
                  </Detail>
                  <Detail label="Mapped"><span className="tabular">{fmtPct(s.mapping_rate)}</span></Detail>
                  <Detail label="Median genes"><span className="tabular">{fmtInt(s.median_genes)}</span></Detail>
                  <Detail label="Median UMIs"><span className="tabular">{fmtInt(s.median_umis)}</span></Detail>
                  {s.mt_pct != null && <Detail label="Mito %"><span className="tabular">{s.mt_pct > 1 ? fmtPctPoints(s.mt_pct) : fmtPct(s.mt_pct)}</span></Detail>}
                </dl>
              ) : (
                <p className="text-[13px] text-muted-foreground">No QC metrics recorded for this sample.</p>
              )}
              {(s.pipeline_date || s.pz_size_bytes != null) && (
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {[
                    s.pipeline_date ? `run ${s.pipeline_date}` : null,
                    s.pz_size_bytes != null ? `${fmtBytes(s.pz_size_bytes)} in file` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </div>

            {qc && (
              <div>
                <h4>QC from the published file</h4>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                  {qc.n_input_reads != null && <Detail label="Input reads"><Reads n={qc.n_input_reads} /></Detail>}
                  {qc.uniquely_mapped_pct != null && <Detail label="Uniquely mapped"><span className="tabular">{fmtPctPoints(qc.uniquely_mapped_pct)}</span></Detail>}
                  {qc.n_cells_called != null && <Detail label="Cells called"><span className="tabular">{fmtInt(qc.n_cells_called)}</span></Detail>}
                  {qc.median_umi != null && <Detail label="Median UMI"><span className="tabular">{fmtInt(qc.median_umi)}</span></Detail>}
                  {qc.median_genes != null && <Detail label="Median genes"><span className="tabular">{fmtInt(qc.median_genes)}</span></Detail>}
                  {qc.exonic_fraction != null && <Detail label="Exonic"><span className="tabular">{fmtPct(qc.exonic_fraction)}</span></Detail>}
                  {qc.intronic_fraction != null && <Detail label="Intronic"><span className="tabular">{fmtPct(qc.intronic_fraction)}</span></Detail>}
                  <Detail label="Seq. saturation"><NotComputed v={qc.sequencing_saturation} /></Detail>
                  {qc.fraction_reads_in_cells != null && <Detail label="Reads in cells"><span className="tabular">{fmtPct(qc.fraction_reads_in_cells)}</span></Detail>}
                  {qc.total_genes_detected != null && <Detail label="Genes detected"><span className="tabular">{fmtInt(qc.total_genes_detected)}</span></Detail>}
                  {qc.reference_build && <Detail label="Reference">{qc.reference_build}</Detail>}
                </dl>
              </div>
            )}

            {processed && (
              <div>
                <h4>Select this sample after loading {gseId}</h4>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <code className="sel">{py}</code>
                    <CopyButton text={py} label="Copy Python selection" />
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <code className="sel">{r}</code>
                    <CopyButton text={r} label="Copy R selection" />
                  </div>
                </div>
              </div>
            )}

            <div>
              <h4>Source records</h4>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <li>
                  <a href={`https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${s.gsm_id}`} target="_blank" rel="noopener noreferrer" className="u">
                    GEO {s.gsm_id}
                  </a>
                </li>
                {s.srr_ids.slice(0, 12).map((srr) => (
                  <li key={srr}>
                    <a href={`https://trace.ncbi.nlm.nih.gov/Traces/?view=run_browser&acc=${srr}`} target="_blank" rel="noopener noreferrer" className="u">
                      {srr}
                    </a>
                  </li>
                ))}
                {s.srr_ids.length > 12 && <li className="text-muted-foreground">+{s.srr_ids.length - 12} more runs</li>}
                {s.srr_ids.length === 0 && <li className="text-muted-foreground">No SRA runs recorded</li>}
              </ul>
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}

export function StudySamplesTable({ gseId, studyTitle, samples, highlightGsm, condition, onClearCondition, qcByGsm }: Props) {
  const [sortCol, setSortCol] = useState<SortCol>("gsm_id");
  const [sortAsc, setSortAsc] = useState(true);
  const [text, setText] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [showAll, setShowAll] = useState(false);

  const hasQc = useMemo(() => samples.some((s) => s.mapping_rate != null || s.median_genes != null), [samples]);
  // the catalog's own mapping rate is often empty; the file's QC has it
  const mapped = (s: GsmRow) => s.mapping_rate ?? qcByGsm?.[s.gsm_id.toUpperCase()]?.mapping_rate ?? null;
  const hasMapped = samples.some((s) => mapped(s) != null);
  const hasReads = useMemo(() => !!qcByGsm && samples.some((s) => qcByGsm[s.gsm_id.toUpperCase()]?.n_input_reads != null), [samples, qcByGsm]);
  // Saturation was never computed by the pipeline (0/null everywhere); only show the column if a real value exists.
  const hasSaturation = useMemo(() => !!qcByGsm && samples.some((s) => (qcByGsm[s.gsm_id.toUpperCase()]?.sequencing_saturation ?? 0) > 0), [samples, qcByGsm]);


  // Auto-expand and reveal the anchored sample.
  useEffect(() => {
    if (!highlightGsm) return;
    if (!samples.some((s) => s.gsm_id.toUpperCase() === highlightGsm)) return;
    setExpanded((prev) => new Set(prev).add(highlightGsm));
    setShowAll(true);
  }, [highlightGsm, samples]);

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) setSortAsc(!sortAsc);
    else {
      setSortCol(col);
      // text sorts A to Z first, numbers largest first
      setSortAsc(isText(col));
    }
  };

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase();
    let out = samples.filter((s) => {
      if (condition?.gsms) {
        if (!condition.gsms.has(s.gsm_id)) return false;
      } else if (condition) {
        const v = s.characteristics?.[condition.key];
        if (!v || v.toLowerCase() !== condition.value.toLowerCase()) return false;
      }
      if (needle) {
        const hay = [
          s.gsm_id,
          s.source,
          s.title,
          s.tissue,
          s.cell_type,
          s.disease,
          s.donor_id,
          s.sex,
          s.protocol,
          s.assay_family,
          ...Object.entries(s.characteristics ?? {}).map(([k, v]) => `${k}: ${v}`),
        ]
          .filter(Boolean)
          .join(" \n ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    out = [...out].sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "gsm_id":
          cmp = gsmNumber(a.gsm_id) - gsmNumber(b.gsm_id);
          break;
        case "status":
          cmp = statusRank(a) - statusRank(b) || gsmNumber(a.gsm_id) - gsmNumber(b.gsm_id);
          break;
        case "n_cells":
          cmp = (a.n_cells ?? -1) - (b.n_cells ?? -1);
          break;
        case "n_cells_called":
          cmp = ((qcByGsm?.[a.gsm_id.toUpperCase()]?.n_cells_called) ?? -1) - ((qcByGsm?.[b.gsm_id.toUpperCase()]?.n_cells_called) ?? -1);
          break;

        case "mapping_rate":
          cmp = (mapped(a) ?? -1) - (mapped(b) ?? -1);
          break;
        case "median_genes":
          cmp = (a.median_genes ?? -1) - (b.median_genes ?? -1);
          break;
        case "n_input_reads":
          cmp = ((qcByGsm?.[a.gsm_id.toUpperCase()]?.n_input_reads) ?? -1) - ((qcByGsm?.[b.gsm_id.toUpperCase()]?.n_input_reads) ?? -1);
          break;
        case "seq_saturation":
          cmp = ((qcByGsm?.[a.gsm_id.toUpperCase()]?.sequencing_saturation) ?? -1) - ((qcByGsm?.[b.gsm_id.toUpperCase()]?.sequencing_saturation) ?? -1);
          break;
        case "assay":
          cmp = (a.assay_family ?? a.protocol ?? "").localeCompare(b.assay_family ?? b.protocol ?? "");
          break;
        case "tissue":
          cmp = tissueOf(a).localeCompare(tissueOf(b)) || gsmNumber(a.gsm_id) - gsmNumber(b.gsm_id);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return out;
  }, [samples, condition, text, sortCol, sortAsc]);

  const visible = showAll ? rows : rows.slice(0, INITIAL_ROWS);
  const hidden = rows.length - visible.length;

  // only the column the rows are sorted by carries an arrow
  const SortIcon = ({ col }: { col: SortCol }) => (sortCol !== col ? null : sortAsc ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />);

  const columns: { col: SortCol | null; label: string; cls?: string; hidden?: boolean }[] = [
    { col: "gsm_id", label: "Sample" },
    // One cell count: cells called in the published file (the API's n_cells). The catalog's raw barcode count is not shown.
    { col: "n_cells", label: "Cells", cls: "num" },

    { col: "mapping_rate", label: "Mapped", cls: "num", hidden: !hasMapped },
    { col: "median_genes", label: "Genes / cell", cls: "num", hidden: !hasQc },
    { col: "n_input_reads", label: "Input reads", cls: "num", hidden: !hasReads },
    { col: "seq_saturation", label: "Seq. saturation", cls: "num", hidden: !hasSaturation },
    { col: "assay", label: "Assay" },
    { col: "tissue", label: "Tissue · cell type" },
    { col: null, label: "Characteristics" },
  ];
  const shownColumns = columns.filter((c) => !c.hidden);
  const sortable = shownColumns.filter((c): c is { col: SortCol; label: string; cls?: string } => c.col !== null);
  // a phone has no column headers: the same fields and the same direction rules, as one line above the samples
  const direction = isText(sortCol) ? (sortAsc ? "A to Z" : "Z to A") : sortAsc ? "smallest first" : "largest first";
  const colSpan = shownColumns.length + 1;

  const anyFilter = !!condition || text.trim() !== "";

  return (
    <div className="samples">
      <div className="tctl">
        <input
          type="search"
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Filter by accession, source or characteristic"
          aria-label="Filter samples"
          className="tfind"
        />
        {condition && (
          <span className="tcond">
            Showing {condition.key}: <b>{condition.value}</b>
            <button type="button" onClick={onClearCondition} className="u">
              Show every sample
            </button>
          </span>
        )}
        <span className="tsort">
          <label>
            Sort by{" "}
            <select value={sortCol} onChange={(e) => e.target.value !== sortCol && toggleSort(e.target.value as SortCol)} aria-label="Sort samples by">
              {sortable.map((c) => (
                <option key={c.col} value={c.col}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="u" onClick={() => toggleSort(sortCol)} aria-label={`Sorted ${direction}; reverse the order`}>
            {direction}
          </button>
        </span>
        <span className="tcount">{anyFilter ? `${fmtInt(rows.length)} of ${fmtInt(samples.length)} samples` : `${fmtInt(samples.length)} samples`}</span>
      </div>

      <div className="tw">
        <table>
          <thead>
            <tr>
              <th className="car" aria-label="Open" />
              {shownColumns.map((c) => (
                <th key={c.label} className={cn(c.cls)} aria-sort={c.col && sortCol === c.col ? (sortAsc ? "ascending" : "descending") : undefined}>
                  {c.col ? (
                    <button type="button" onClick={() => toggleSort(c.col as SortCol)}>
                      {c.label}
                      <SortIcon col={c.col} />
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr className="none">
                <td colSpan={colSpan}>No samples match these filters.</td>
              </tr>
            )}
            {visible.map((s) => {
              const hl = highlightGsm === s.gsm_id.toUpperCase();
              const open = expanded.has(s.gsm_id.toUpperCase()) || expanded.has(s.gsm_id);
              const pairs = conditionPairs(s.characteristics, 3);
              const nPairs = Object.keys(s.characteristics ?? {}).length;
              const tissueCell = [s.tissue ?? s.characteristics?.tissue ?? s.tissue_group, s.cell_type].filter(Boolean).join(" · ");
              const f = s.facts ?? {};
              const factLine = [
                f.tissue_type,
                ...(f.cell_line ?? []).map((c) => c.name ?? c.id),
                f.tumor_sample_type,
                ...(f.disease ?? []).map((d) => d.label ?? d.id),
              ].filter(Boolean).join(" · ");
              const qc = qcByGsm?.[s.gsm_id.toUpperCase()];
              return (
                <Fragment key={s.gsm_id}>
                  <tr id={s.gsm_id} className={cn("srow", open && "open", hl && "hl")} onClick={() => toggleExpanded(s.gsm_id)}>
                    <td className="car">
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={`${s.gsm_id}-details`}
                        aria-label={`${open ? "Hide" : "Show"} details for ${s.gsm_id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpanded(s.gsm_id);
                        }}
                      >
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </td>
                    <td className="acc">
                      <span className="gid">{s.gsm_id}</span>
                      {s.organism_label && <div className="sub org">{s.organism_label}</div>}
                      {!!s.same_library?.length && <SameLibraryNote s={s} gseId={gseId} />}
                    </td>
                    <td className={cn("num cells", s.suspect_cells && "warn")}>
                      {s.n_cells == null ? (
                        "—"
                      ) : s.suspect_cells ? (
                        <span title="Known plate-protocol counting bug — value under review">
                          <AlertTriangle size={11} className="inline" aria-hidden="true" /> {fmtInt(s.n_cells)}
                        </span>
                      ) : (
                        fmtInt(s.n_cells)
                      )}
                    </td>
                    {hasMapped && <td className="num q">{fmtPct(mapped(s))}</td>}
                    {hasQc && <td className="num q">{fmtInt(s.median_genes)}</td>}
                    {hasReads && <td className="num q">{qc?.n_input_reads != null ? <Reads n={qc.n_input_reads} /> : "—"}</td>}
                    {hasSaturation && <td className="num q"><NotComputed v={qc?.sequencing_saturation} /></td>}
                    <td className="nowrap asy" title={s.protocol ?? undefined}>
                      {s.assay_family ?? protocolLabel(s.protocol)}
                    </td>
                    <td className="txt tis">
                      <div className="cut" title={tissueCell || undefined}>{tissueCell || <span className="faint">—</span>}</div>
                      {factLine && <div className="cut sub" title="From the sample's own GEO fields: tissue type (CELLxGENE), cell line (Cellosaurus), tumour sample type (GDC), disease (MONDO)">{factLine}</div>}
                    </td>
                    <td className="txt wide chr">
                      {pairs.length ? (
                        <ul>
                          {pairs.map((p) => (
                            <li key={p} className="cut" title={p}>
                              {p}
                            </li>
                          ))}
                          {nPairs > pairs.length && <li className="faint">+{nPairs - pairs.length} more</li>}
                        </ul>
                      ) : s.source ? (
                        <span className="cut faint" title={s.source}>{s.source}</span>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                  </tr>
                  {open && <ExpandedRow s={s} gseId={gseId} studyTitle={studyTitle} colSpan={colSpan} qc={qc} />}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {hidden > 0 && (
        <button type="button" onClick={() => setShowAll(true)} className="u tmore">
          Show all {fmtInt(rows.length)} samples
        </button>
      )}
    </div>
  );
}

export default StudySamplesTable;
