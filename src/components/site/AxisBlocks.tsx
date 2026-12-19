/**
 * The per-filter template of docs/METADATA-AXES-PLAN.md section 15 for one field on /docs/labels: Source and Known failure modes are written
 * with the field's method text; Method, Coverage and How well are generated from public/data/benchmarks/curation-<axis>.json, so a number is
 * never typed twice. While the file loads (or cannot be read) the generated blocks say so.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { count, pct, useCuration, type CurationAxis } from "@/lib/curation";

const Block = ({ title, children }: { n: number; title: string; children: ReactNode }) => (
  <div className="mt-3 ax-b">
    <h4 className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
      {title}
    </h4>
    <div className="mt-1 text-[14.5px] leading-relaxed">{children}</div>
  </div>
);

function MethodBlock({ c }: { c: CurationAxis }) {
  const { classes, note } = c.provenance;
  return (
    <>
      <p>
        {classes.map((k, i) => (
          <span key={k.class}>
            {i > 0 && " · "}
            {k.class} {k.share == null ? "(share not reported)" : pct(k.share, 0)}
          </span>
        ))}
      </p>
      <p className="text-muted-foreground">{note}</p>
    </>
  );
}

function CoverageBlock({ c, field }: { c: CurationAxis; field: string }) {
  const f = c.coverage.fields.find((x) => x.name === field) ?? c.coverage.fields[0];
  const geo = c.absence.geo_states;
  return (
    <>
      <p>
        {count(f.cells)} cells ({pct(f.cells_share)})
        {f.samples != null && <> · {count(f.samples)} samples ({pct(f.samples_share)})</>}
        {f.studies != null && <> · {count(f.studies)} studies ({pct(f.studies_share)})</>}
        <span className="text-muted-foreground"> · of {count(c.coverage.totals.cells)} cells, {count(c.coverage.as_of ? c.coverage.totals.samples : null)} samples, as of {c.coverage.as_of}</span>
      </p>
      <p>{c.absence.meaning}</p>
      {geo && (
        <p>
          GEO states it for {pct(geo.value)} of {geo.scope} ({geo.citation}, n = {count(geo.n)}) and this catalog reads it for {pct(f.cells_share, 0)} of cells. The rest is a
          gap in how the records are normalized, not in what GEO holds.
        </p>
      )}
    </>
  );
}

function HowWellBlock({ c, axis }: { c: CurationAxis; axis: string }) {
  const h = c.how_well;
  if (h.state !== "measured" || h.checks.length === 0) {
    return (
      <p>
        Not yet measured. {h.reason}{" "}
        {h.checks.length > 0 && <span>Check run: {h.checks.map((k) => k.summary).join(" ")}</span>}
      </p>
    );
  }
  return (
    <>
      <ul className="list-disc pl-5">
        {h.checks.map((k) => (
          <li key={k.id}>
            <strong>{k.name}.</strong> {k.summary}
            {k.date && <span className="text-muted-foreground"> n = {count(k.n)} {k.n_unit}, {k.date}.</span>}
            {!k.independent && <span className="text-muted-foreground"> The two sources are not independent.</span>}
            {k.partial && <span className="text-muted-foreground"> Partly independent.</span>}
            {k.headline && (
              <ul className="list-disc pl-5">
                {k.headline.map((g) => (
                  <li key={g.gate}>
                    {g.label} ({g.gate}): {count(g.cells)} cells in samples that state it, {count(g.same_or_finer_cells)} called it or finer, {pct(g.agreement)}
                    {g.agreement < 0.1 && g.cultured_share > 0.5 && <>; {pct(g.cultured_share)} are called cultured cell instead</>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        These are consistency checks, not accuracy: both sources can be wrong, a sorted population is never pure, and a disagreement does not say which source is at fault.{" "}
        <Link to={`/benchmarking/curation-${axis}`}>Full result</Link>.
      </p>
    </>
  );
}

/** The five blocks for one field. `axis` is the curation file, `field` the coverage row for this section. */
export function AxisBlocks({ axis, field, source, failures }: { axis: string; field?: string; source: ReactNode; failures: ReactNode[] }) {
  const all = useCuration();
  const c = all?.[axis];
  const pending = <p className="text-muted-foreground">{all ? "Not available." : "Loading."}</p>;
  return (
    <div className="mt-4 rounded-lg border border-border px-4 pb-4 pt-1 ax">
      <Block n={1} title="Source">{source}</Block>
      <Block n={2} title="Method">{c ? <MethodBlock c={c} /> : pending}</Block>
      <Block n={3} title="Coverage">{c ? <CoverageBlock c={c} field={field ?? c.coverage.fields[0].name} /> : pending}</Block>
      <Block n={4} title="How well">{c ? <HowWellBlock c={c} axis={axis} /> : pending}</Block>
      <Block n={5} title="Known failure modes">
        <ul className="list-disc pl-5">
          {failures.map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ul>
      </Block>
    </div>
  );
}
