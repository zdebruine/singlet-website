import { Link } from "react-router-dom";
import { fmtCompact, fmtInt, organismLabel } from "@/lib/catalog-display";
import type { RelatedStudy } from "@/integrations/api/types";

interface RelatedStudiesProps {
  related: RelatedStudy[];
}

/** Up to 8 related studies with a one-line reason each. Hidden entirely when empty. */
export function RelatedStudies({ related }: RelatedStudiesProps) {
  if (!related.length) return null;
  const items = related.slice(0, 8);

  return (
    <section className="sec" aria-labelledby="related-h">
      <h2 id="related-h">Related studies</h2>
      <div className="relh" aria-hidden="true"><span>Study</span><span /><span className="rn">Samples</span><span className="rn">Cells</span></div>
      <ul className="rel">
        {items.map((r) => (
          <li key={r.gse_id}>
            <Link to={`/study/${r.gse_id}`}>
              <span className="ra">{r.gse_id}</span>
              <span className="rt">
                <span className="rtt">{r.title ?? "Untitled study"}</span>
                <span className="rm">
                  {[
                    organismLabel(r.organism_label) || null,
                    r.tissue_groups.length ? r.tissue_groups.slice(0, 2).join(", ") : null,
                    r.year ? String(r.year) : null,
                    r.reason,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  <span className="rmn">
                    {r.n_done > 0 ? ` · ${fmtInt(r.n_done)} samples` : ""}
                    {r.n_cells > 0 ? ` · ${fmtCompact(r.n_cells)} cells` : ""}
                  </span>
                </span>
              </span>
              <span className="rn">{r.n_done > 0 ? fmtInt(r.n_done) : "—"}</span>
              <span className="rn">{r.n_cells > 0 ? fmtCompact(r.n_cells) : "—"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
