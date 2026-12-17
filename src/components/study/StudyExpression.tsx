/** The study page's "What changed" and "Look up a gene": the explorer's figures at a first look, read once they come near the screen. */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { useInView } from "@/hooks/useInView";
import { EffectsFigure, GeneFigure, TypeCards, useComparison, whyNot } from "@/components/explore/compare";
import { GeneField } from "@/components/explore/FigureCard";
import { geneFinder } from "@/components/explore/views";
import { strongest } from "@/lib/explore/model";
import { useStudy, type Study } from "@/lib/explore/study";
import "@/styles/explore.css";

function Sections({ s }: { s: Study }) {
  const c = s.contrasts.find((x) => x.kind === "biological") ?? s.contrasts[0] ?? null;
  const [cell, setCell] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const v = useComparison(s, c, cell);
  if (!v || !v.chosen) return null;
  const gene = picked ?? v.lead;
  const href = `/explore?${new URLSearchParams({ study: s.gse, contrast: v.c.id, cell: v.chosen.id, ...(gene ? { gene } : {}) })}`;
  const lead = v.now ? strongest(v.now, 2) : null;
  const names = lead ? [...lead.up, ...lead.down].map((i) => s.x!.genes.name(v.now!.keep[i])) : [];
  return (
    <>
      <section className="sec" aria-labelledby="changed-h">
        <h2 id="changed-h">What changed</h2>
        <p>
          Counts are summed per {v.units.kind} within each cell type, then {v.c.test.name} is {v.chosen.status === "tested" ? "tested" : "set"} against {v.c.reference.name}.{" "}
          {v.chosen.status === "effects" && `${whyNot(v)} `}
          <Link to={href} className="u">Open in the explorer <ArrowRight size={13} className="inline" aria-hidden="true" /></Link>
        </p>
        <TypeCards v={v} onPick={(id) => (setCell(id), setPicked(null))} />
        <EffectsFigure s={s} v={v} n={8} gene={gene} onGene={setPicked} href={href} />
      </section>
      {gene && (
        <section className="sec" aria-labelledby="gene-h">
          <h2 id="gene-h" style={{ marginBottom: 10 }}>Look up a gene</h2>
          <div className="lookup">
            <GeneField find={geneFinder(s)} onPick={setPicked} label="Gene symbol" />
            {[...new Set([gene, ...names])].map((g) => (
              <button key={g} type="button" className="chip" aria-pressed={g === gene} onClick={() => setPicked(g)}><i>{g}</i></button>
            ))}
          </div>
          <GeneFigure s={s} v={v} gene={gene} onType={setCell} href={href} />
        </section>
      )}
    </>
  );
}

export function StudyExpression({ gse }: { gse: string }) {
  const [host, seen] = useInView<HTMLDivElement>("500px");
  const { study } = useStudy(seen ? gse : null);
  return <div ref={host}>{study?.x && study.groups && <Sections s={study} />}</div>;
}
