import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { contrastRows, KIND_TEXT, STRENGTH, strengthText, type ContrastRowView, type SideView } from "@/lib/study-contrasts";
import { CONFOUND_TEXT, type StudyDesignView } from "../../../functions/_shared/design-view";

// The letter carries the grade; color only reinforces it (theme tokens, as in DesignPanel).
export const GRADE_CLASS: Record<string, string> = {
  A: "border-primary/50 bg-primary/10 text-primary",
  B: "border-[var(--border-strong)] text-foreground",
  C: "border-warning-border bg-warning-tint text-warning",
  D: "border-border text-muted-foreground",
};

const SHOWN = 4;

interface Props {
  design: StudyDesignView;
  inFile: Set<string>;
  cellsByGsm?: Record<string, number | null | undefined>;
  /** contrasts that have precomputed differential expression: a link to it is shown */
  withResults?: Set<string>;
  onShowResults?: (id: string) => void;
}

/**
 * What the study compared, one row per curated contrast: the two sides with their samples, donors and cells in the published file,
 * what else differs, how strong the design is, and links that open a side or both in the search page. Biological comparisons come
 * first; technical ones (preparation, technology, batch) last and labeled.
 */
export function StudyContrasts({ design, inFile, cellsByGsm, withResults, onShowResults }: Props) {
  const rows = useMemo(() => contrastRows(design, inFile, cellsByGsm), [design, inFile, cellsByGsm]);
  const [all, setAll] = useState(false);
  if (design.tier === "unresolved") return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <section className="mb-6" aria-labelledby="compared-h">
      <div className="flex items-baseline justify-between gap-3 mb-2 flex-wrap">
        <h2 id="compared-h" className="text-[18px]">What was compared</h2>
        <span className="text-[12px] text-muted-foreground">{design.tier === "confirmed" ? "curated and checked" : "curated from the GEO record, not yet checked against the paper"}</span>
      </div>
      {rows.length === 0 ? (
        <p className="surface px-4 py-3 text-[13px] text-muted-foreground">
          {design.held > 0 ? "The groups are not settled yet, so no comparison is listed." : "The design supports no comparison between groups."}
        </p>
      ) : (
        <ul className="space-y-2">
          {shown.map((r) => (
            <ContrastCard key={r.id} r={r} hasResults={!!withResults?.has(r.id)} onShowResults={onShowResults} />
          ))}
        </ul>
      )}
      {rows.length > SHOWN && (
        <button type="button" className="mt-2 inline-flex items-center gap-1 text-[12.5px] text-primary hover:underline" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {all ? "Show fewer" : `Show ${fmtInt(rows.length - SHOWN)} more ${rows.length - SHOWN === 1 ? "comparison" : "comparisons"}`}
        </button>
      )}
      {(design.collapsed.length > 0 || design.held > 0) && (
        <ul className="mt-2 space-y-0.5 text-[12.5px] text-muted-foreground">
          {design.collapsed.map((g) => (
            <li key={g.factor_id}>
              The {fmtInt(g.n_levels)} levels of {g.factor} can also be compared with each other ({fmtInt(g.n_pairs)} {g.n_pairs === 1 ? "pair" : "pairs"}, not listed).
            </li>
          ))}
          {design.held > 0 && <li>{fmtInt(design.held)} more {design.held === 1 ? "comparison is" : "comparisons are"} held back until the groups are settled.</li>}
        </ul>
      )}
    </section>
  );
}

function SideBox({ s, href, label }: { s: SideView; href: string; label: string }) {
  const off = s.nStudy - s.gsms.length;
  return (
    <div className="min-w-0 rounded border border-border px-3 py-2">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="font-medium text-foreground truncate" title={s.name}>{s.name}</div>
      {/* samples and cells count what is in the file; donors come from the design, which covers the whole study */}
      <div className="mt-0.5 text-[12.5px] text-muted-foreground tabular">
        {fmtInt(s.gsms.length)} {s.gsms.length === 1 ? "sample" : "samples"}
        {s.cells != null ? ` · ${fmtCompact(s.cells)} cells` : ""}
        {off > 0 || s.donors != null ? " in the file" : ""}
      </div>
      {(off > 0 || s.donors != null) && (
        <div className="text-[12px] text-muted-foreground tabular" title="The study's own counts, including samples whose counts are not in the published file">
          Study: {fmtInt(s.nStudy)} {s.nStudy === 1 ? "sample" : "samples"}
          {s.donors != null ? ` · ${fmtInt(s.donors)} ${s.donors === 1 ? "donor" : "donors"}` : ""}
        </div>
      )}
      {s.gsms.length > 0 && (
        <Link to={href} className="mt-1 inline-block text-[12.5px] text-primary hover:underline">
          Open in search →
        </Link>
      )}
    </div>
  );
}

function ContrastCard({ r, hasResults, onShowResults }: { r: ContrastRowView; hasResults: boolean; onShowResults?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const strength = STRENGTH[r.grade] ?? STRENGTH.D;
  const shared = Object.entries(r.shared);
  const aligned = r.differs.filter((d) => d.aligned);
  return (
    <li className={cn("surface px-4 py-3 text-[13px]", r.kind === "technical" && "border-dashed")}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={cn("rounded border px-1.5 text-[11px] font-mono font-semibold", GRADE_CLASS[r.grade])} title={`Grade ${r.grade}: ${strength.text}`}>
          {r.grade}
        </span>
        <h3 className="text-[14px] font-medium text-foreground">
          {r.test.name} <span className="text-muted-foreground font-normal">vs</span> {r.reference.name}
        </h3>
        {r.kind === "technical" && <span className="rounded border border-border px-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">Technical</span>}
        <span className="text-[12px] text-muted-foreground">
          {r.factor} · {r.stated ? "stated by the authors" : "derived from the groups"}
        </span>
      </div>
      <p className="mt-1 text-[12.5px] text-muted-foreground">
        <span className="text-foreground">{strength.word}.</span> {strengthText(r)}
        {r.kind !== "biological" ? ` ${KIND_TEXT[r.kind]}` : ""}
      </p>
      {r.confounds.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-[12.5px] text-warning">
          {r.confounds.map((k) => (
            <li key={k}>{CONFOUND_TEXT[k] ?? k.replace(/_/g, " ")}</li>
          ))}
        </ul>
      )}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <SideBox s={r.test} href={r.links.test} label="Test" />
        <SideBox s={r.reference} href={r.links.reference} label="Reference" />
      </div>
      {aligned.length > 0 && (
        <p className="mt-2 text-[12.5px]">
          <span className="text-muted-foreground">Also changes with the groups: </span>
          {aligned.map((d) => `${d.attribute} (${d.test_values.join(", ") || "—"} vs ${d.reference_values.join(", ") || "—"})`).join("; ")}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
        {r.test.gsms.length > 0 && r.reference.gsms.length > 0 && (
          <Link to={r.links.both} className="text-primary hover:underline">
            Compare both sides in search →
          </Link>
        )}
        {hasResults && onShowResults && (
          <button type="button" className="text-primary hover:underline" onClick={() => onShowResults(r.id)}>
            What changed →
          </button>
        )}
        <button type="button" className="ml-auto inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} details
        </button>
      </div>
      {open && (
        <dl className="mt-2 grid gap-1.5 text-[12.5px]">
          {shared.length > 0 && (
            <div>
              <dt className="text-muted-foreground">Both sides share</dt>
              <dd>{shared.map(([k, v]) => `${k}: ${v}`).join(" · ")}</dd>
            </div>
          )}
          {r.differs.length > 0 && (
            <div>
              <dt className="text-muted-foreground">Also differs</dt>
              <dd>
                <ul>
                  {r.differs.map((d) => (
                    <li key={d.attribute} className={cn(d.aligned && "text-warning")}>
                      {d.attribute}: {d.test_values.join(", ") || "—"} <span className="text-muted-foreground">vs</span> {d.reference_values.join(", ") || "—"}
                      {d.aligned ? " (changes with the groups)" : ""}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {r.pairing && (
            <div>
              <dt className="text-muted-foreground">Pairing</dt>
              <dd>{r.pairing === "unknown" ? "not stated" : r.pairing}</dd>
            </div>
          )}
          <div>
            <dt className="text-muted-foreground">Samples</dt>
            <dd className="font-mono text-[11.5px] break-words">
              {r.test.gsms.join(", ") || "—"} <span className="font-sans text-muted-foreground">vs</span> {r.reference.gsms.join(", ") || "—"}
            </dd>
          </div>
          {r.evidence && (
            <div>
              <dt className="text-muted-foreground">Evidence</dt>
              <dd className="italic">“{r.evidence}”</dd>
            </div>
          )}
        </dl>
      )}
    </li>
  );
}
