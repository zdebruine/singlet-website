import { useQuery } from "@tanstack/react-query";
import { fetchContrast, fieldName, type ContrastResult } from "@/integrations/api/cells";
import { fmtInt } from "@/lib/catalog-display";
import type { Group } from "@/lib/groups";

type Draft = { name: string; where: unknown };

/**
 * How the first two groups meet as a comparison (/api/cells/contrast): inside the same studies or only across studies, the
 * control the first group suggests when it stands alone, the curated contrasts of the studies it covers, and a matched control
 * from other studies. Each offer is one click that sets the groups.
 */
export function ContrastDesign({ groups, onAdd, onSet }: { groups: Group[]; onAdd: (d: Draft) => void; onSet: (d: Draft[]) => void }) {
  const a = groups[0];
  const b = groups[1];
  const q = useQuery({
    queryKey: ["contrast", JSON.stringify(a?.where ?? null), JSON.stringify(b?.where ?? null)],
    queryFn: ({ signal }) => fetchContrast(a.where, b?.where ?? null, b ? { names: [a.name || "Group 1", b.name || "Group 2"] } : {}, signal),
    enabled: !!a,
    staleTime: 300_000,
    retry: false,
  });
  if (!a) return null;
  const r: ContrastResult | undefined = q.data;
  const nameA = a.name || "Group 1";
  const nameB = b?.name || "Group 2";

  return (
    <section aria-label="Study design" className="mt-2 border-t pt-4 lp-hair">
      <h3 className="text-[14.5px] font-semibold">Study design</h3>
      {q.isLoading ? (
        <p className="mt-1.5 text-[14px] text-muted-foreground">Checking…</p>
      ) : q.isError || !r ? (
        <p className="mt-1.5 text-[14px] text-muted-foreground">The design check is not available right now.</p>
      ) : (
        <div className="mt-1.5 space-y-3 text-[14px] leading-relaxed">
          {b && <p>{designText(r, nameA, nameB)}</p>}
          {b && r.within_study.where && r.design === "mixed" && (
            <button type="button" className="sc-action" onClick={() => onSet([{ name: nameA, where: r.within_study.where!.a }, { name: nameB, where: r.within_study.where!.b }])}>
              Keep only the {r.within_study.studies === 1 ? "study" : `${fmtInt(r.within_study.studies)} studies`} that hold both
            </button>
          )}
          {!b && r.suggested_control && (
            <div>
              <p>
                Suggested control: {r.suggested_control.why}. {r.design !== "empty" && designText(r, nameA, "the control")}
              </p>
              <button type="button" className="sc-action mt-2" onClick={() => onAdd({ name: "Control", where: r.suggested_control!.where })}>
                Add this control
              </button>
            </div>
          )}
          {!b && !r.suggested_control && <p className="text-muted-foreground">Add a second group to compare, or use a contrast below.</p>}
          {b && r.matched_control && (
            <div>
              <p>
                {nameB} can be limited to the {matchedFields(r.matched_control.where, b.where)} most of {nameA} has, so the groups differ less by study.
              </p>
              <button type="button" className="sc-action mt-2" onClick={() => onSet([{ name: nameA, where: a.where }, { name: nameB, where: r.matched_control!.where }, ...groups.slice(2).map((g) => ({ name: g.name, where: g.where }))])}>
                Match {nameB} to {nameA}
              </button>
            </div>
          )}
          {r.curated.length > 0 && (
            <div>
              <p className="text-muted-foreground">Contrasts the studies themselves make:</p>
              <ul className="mt-1">
                {r.curated.slice(0, 5).map((c) => (
                  <li key={c.contrast_id} className="flex items-baseline justify-between gap-3 py-1">
                    <span className="min-w-0 truncate" title={`${c.label} (${c.gse_id})`}>
                      {c.label} <span className="text-muted-foreground">· {c.gse_id}</span>
                    </span>
                    <button type="button" className="lp-tool !h-7 shrink-0 !text-[13px]" onClick={() => onSet(curatedDrafts(c))}>
                      Use
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.notes.map((n) => (
            <p key={n} className="text-[13px] text-muted-foreground">
              {n}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/** The fields a matched control adds to the second group, in words. */
function matchedFields(where: unknown, before: unknown): string {
  const leaves = (e: unknown): string[] => {
    if (!e || typeof e !== "object") return [];
    const o = e as Record<string, unknown>;
    if (typeof o.field === "string") return [o.field];
    return [...(Array.isArray(o.and) ? o.and : []), ...(Array.isArray(o.or) ? o.or : [])].flatMap(leaves);
  };
  const had = new Set(leaves(before));
  const added = [...new Set(leaves(where).filter((f) => !had.has(f)))].map((f) => fieldName(f));
  return added.length > 1 ? `${added.slice(0, -1).join(", ")} and ${added[added.length - 1]}` : (added[0] ?? "fields");
}

function curatedDrafts(c: ContrastResult["curated"][number]): Draft[] {
  const [test, ref] = c.label.split(/\s+vs\.?\s+/i);
  return [
    { name: (test || "Test").slice(0, 48), where: c.where.a },
    { name: (ref || "Reference").slice(0, 48), where: c.where.b },
  ];
}

/** One sentence on where the two groups meet. */
export function designText(r: ContrastResult, a: string, b: string): string {
  const n = r.within_study.studies;
  const both = n === 1 ? "one study holds both groups" : `${fmtInt(n)} studies hold both groups`;
  switch (r.design) {
    case "within":
      return `Every sample sits in a study that holds both groups (${both}), so the comparison can be made inside each study.`;
    case "mixed":
      return `${both[0].toUpperCase()}${both.slice(1)}. The rest of ${a} and ${b} come from different studies, where study and group cannot be told apart.`;
    case "between":
      return `No study holds both groups, so ${a} and ${b} differ by study as well as by what you chose. A matched control or a curated contrast avoids that.`;
    default:
      return "One of the groups has no samples.";
  }
}

export default ContrastDesign;
