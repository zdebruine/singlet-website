import { useEffect, useId, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { usePageMeta } from "@/hooks/usePageMeta";
import { API_BASE } from "@/integrations/api/client";
import { fieldName } from "@/integrations/api/cells";
import { fmtInt } from "@/lib/catalog-display";
import { useGroups } from "@/lib/groups";
import type { ContrastKind, Covariate, RecurringGroup, RecurringResult } from "../../functions/_shared/cells/contrast";

type Detail = RecurringResult["detail"];

/** The kinds of contrast, in the order the list gives them (functions/_shared/cells/contrast.ts contrastKind). */
const KINDS: { kind: ContrastKind; title: string; about: string }[] = [
  { kind: "biology", title: "Biology", about: "A disease, treatment, tissue or genotype against its reference." },
  { kind: "technical", title: "Technical", about: "Batch, run, library, chemistry or replicate: how the cells were measured, not what they are." },
  { kind: "versus_rest", title: "One level against the rest", about: "One group against every other sample of its study, so the reference is a mixture." },
];

const COVARIATES: { id: Covariate; label: string }[] = [
  { id: "organism", label: "Species" },
  { id: "tissue_general", label: "Tissue" },
  { id: "cell_type", label: "Cell type" },
  { id: "assay", label: "Assay" },
  { id: "chemistry", label: "Chemistry" },
  { id: "suspension_type", label: "Cells or nuclei" },
  { id: "sample_source", label: "Material" },
  { id: "sex", label: "Sex" },
  { id: "age_band", label: "Age band" },
  { id: "ancestry", label: "Ancestry" },
];
const labelOf = (id: string) => COVARIATES.find((c) => c.id === id)?.label ?? id;

async function fetchRecurring(hold: Covariate[], minStudies: number, key: string | null, signal?: AbortSignal): Promise<RecurringResult> {
  const p = new URLSearchParams({ recurring: "1", hold: hold.join(","), min_studies: String(minStudies), limit: "100" });
  if (key) p.set("key", key);
  const r = await fetch(`${API_BASE}/api/cells/contrast?${p}`, { signal, headers: { Accept: "application/json" } });
  const j = (await r.json().catch(() => null)) as (RecurringResult & { error?: string; message?: string }) | null;
  if (!r.ok || !j || j.error) throw new Error(j?.message ?? `The contrast service answered ${r.status}.`);
  return j;
}

/** The covariates of a group in a line: which agree between its studies, which differ. */
function Components({ g }: { g: RecurringGroup }) {
  const rows = g.components.filter((c) => c.match !== "unrecorded");
  return (
    <div className="mt-2 overflow-x-auto">
    <table className="w-full text-[13.5px]">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th scope="col" className="py-1 pr-3 font-normal">Covariate</th>
          <th scope="col" className="py-1 pr-3 font-normal">Across the studies</th>
          <th scope="col" className="py-1 font-normal">Values (studies)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.field} className="border-t lp-hair align-top">
            <th scope="row" className="py-1 pr-3 text-left font-normal">{labelOf(c.field)}</th>
            <td className="py-1 pr-3">{c.match === "held" ? "held fixed" : c.match === "all" ? "the same" : "differs"}</td>
            <td className="break-words py-1 text-muted-foreground">
              {c.values.map((v) => `${v.value} (${v.studies})`).join(", ")}
              {c.recorded_studies < g.studies && <span> · recorded in {c.recorded_studies} of {g.studies}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

function GroupRow({ g, hold }: { g: RecurringGroup; hold: Covariate[] }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({ queryKey: ["recurring-detail", g.key, hold.join(",")], queryFn: ({ signal }) => fetchRecurring(hold, g.studies, g.key, signal), enabled: open, staleTime: 300_000, retry: false });
  const d: Detail = detail.data?.detail;
  const panel = useId();
  // members are contrasts: a study with two of them is one study, and the list is cut at 50 contrasts
  const studies = [...new Set(g.members.map((m) => m.gse_id))];
  const more = g.studies - Math.min(studies.length, 8);
  const navigate = useNavigate();
  const { clear, add } = useGroups();
  // the two sides as kept groups, on /compare: the controls, donor pairing and other differences of the contrast builder
  const design = () => {
    if (!g.where) return;
    clear();
    add([
      { name: g.test.slice(0, 48), where: g.where.a, cells: g.cells.test },
      { name: g.reference.slice(0, 48), where: g.where.b, cells: g.cells.reference },
    ]);
    navigate("/compare");
  };
  return (
    <li className="surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="min-w-0 break-words text-[16px] font-semibold leading-snug">
          {g.test} <span className="font-normal text-muted-foreground">vs</span> {g.reference}
        </h2>
        <p className="text-[14px]">
          <strong>{fmtInt(g.studies)}</strong> studies
        </p>
      </div>
      <p className="mt-1 text-[13.5px] text-muted-foreground">
        {g.held.length > 0 && <>{g.held.map((h) => `${labelOf(h.field)}: ${h.value}`).join(" · ")} · </>}
        {fmtInt(g.cells.test)} test cells in {fmtInt(g.samples.test)} samples · {fmtInt(g.cells.reference)} reference cells in {fmtInt(g.samples.reference)} samples
      </p>
      <p className="mt-1 text-[13.5px]">
        {studies.slice(0, 8).map((gse, i) => (
          <span key={gse}>
            {i > 0 && ", "}
            <Link to={`/study/${gse}`} className="text-primary underline underline-offset-2">
              {gse}
            </Link>
          </span>
        ))}
        {more > 0 && <span className="text-muted-foreground"> and {fmtInt(more)} more</span>}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {g.where ? (
          <Link className="sc-action" aria-label={`Compare these cells: ${g.test} vs ${g.reference}`} to={`/search?${new URLSearchParams({ contrast: g.key, hold: hold.join(",") })}`}>
            Compare these cells
          </Link>
        ) : null}
        {g.where ? (
          <button type="button" className="lp-tool !h-8 !text-[13.5px]" onClick={design} aria-label={`Check the design: ${g.test} vs ${g.reference}`}>
            Check the design
          </button>
        ) : (
          <span className="text-[13px] text-muted-foreground">Too many contrasts to compare at once; hold a covariate fixed.</span>
        )}
        <button type="button" className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
          <ChevronRight size={14} className={open ? "rotate-90 transition-transform" : "transition-transform"} aria-hidden="true" />
          What matches and what differs
        </button>
      </div>
      {open && (
        <div id={panel} className="mt-2 text-[14px]">
          <Components g={g} />
          {g.variants.test.length + g.variants.reference.length > 2 && (
            <p className="mt-2 text-[13px] text-muted-foreground">
              Written as: {g.variants.test.join(" / ")} vs {g.variants.reference.join(" / ")}
            </p>
          )}
          <p className="mt-3 font-medium">Between its test and reference cells</p>
          {detail.isLoading ? (
            <p className="text-[13.5px] text-muted-foreground" role="status">
              Checking…
            </p>
          ) : d && d.differences.length ? (
            <ul className="mt-1 space-y-0.5 text-[13.5px]">
              {d.differences.map((x) => (
                <li key={x.field} className="break-words">
                  {fieldName(x.field)}: {x.a.map((v) => v.label).join(", ")} against {x.b.map((v) => v.label).join(", ")}
                  <span className="text-muted-foreground"> (distance {x.distance})</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13.5px] text-muted-foreground">{detail.isError ? "Not available right now." : "Nothing else differs by more than a quarter."}</p>
          )}
        </div>
      )}
    </li>
  );
}

const RecurringContrasts = () => {
  usePageMeta({
    title: "Contrasts that recur across studies",
    description: "Comparisons that more than one study in the catalog makes, from the studies' own curated designs, with how many studies and cells each has.",
    path: "/contrasts",
  });
  const [hold, setHold] = useState<Covariate[]>(["organism"]);
  const { groups } = useGroups();
  const [minStudies, setMinStudies] = useState(2);
  // the field is text while it is typed ("1" on the way to "10"); the number is taken once it is a valid one, after a pause
  const [minText, setMinText] = useState("2");
  useEffect(() => {
    const n = Number(minText);
    if (!Number.isInteger(n) || n < 2 || n > 50) return;
    const t = setTimeout(() => setMinStudies(n), 400);
    return () => clearTimeout(t);
  }, [minText]);
  const q = useQuery({ queryKey: ["recurring", hold.join(","), minStudies], queryFn: ({ signal }) => fetchRecurring(hold, minStudies, null, signal), staleTime: 300_000, retry: false });
  const r = q.data;
  const toggle = (c: Covariate) => setHold((h) => (h.includes(c) ? h.filter((x) => x !== c) : [...h, c]));
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1 container-site py-12 md:py-16">
        <div className="max-w-3xl">
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tightest text-foreground">Contrasts that recur across studies</h1>
          <p className="mt-3 text-[15px] text-muted-foreground">
            A comparison that several studies make is stronger evidence than any one study's arms. These are the comparisons that more than one study's own curated design contains, counted by study.
            Choose what to hold fixed: a contrast then counts only among studies whose cells share it.
          </p>
          {groups.length > 0 && (
            <p className="mt-3 text-[14px]">
              <Link to="/compare" className="text-primary underline underline-offset-2">
                Your comparison ({groups.length} {groups.length === 1 ? "group" : "groups"})
              </Link>
            </p>
          )}
          <fieldset className="mt-5">
            <legend className="text-[13px] text-muted-foreground">Hold fixed</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[14px]">
              {COVARIATES.map((c) => (
                <label key={c.id} className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={hold.includes(c.id)} onChange={() => toggle(c.id)} />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mt-3 inline-flex items-center gap-2 text-[14px]">
            At least
            <input
              type="number"
              inputMode="numeric"
              min={2}
              max={50}
              value={minText}
              onChange={(e) => setMinText(e.target.value)}
              onBlur={() => {
                const n = Number(minText);
                if (Number.isInteger(n) && n >= 2 && n <= 50) setMinStudies(n);
                else setMinText(String(minStudies));
              }}
              aria-describedby="min-studies-range"
              className="h-8 w-16 rounded border bg-background px-2"
            />
            studies
            <span id="min-studies-range" className="sr-only">
              2 to 50
            </span>
          </label>
          {r && (
            <p className="mt-4 text-[14px] text-muted-foreground" role="status">
              {fmtInt(r.totals.curated_contrasts)} curated contrasts in {fmtInt(r.totals.studies_with_contrast)} studies make {fmtInt(r.totals.distinct_contrasts)} distinct comparisons; {fmtInt(r.totals.recurring_contrasts)} of them
              recur, and {fmtInt(r.totals.groups)} {r.totals.groups === 1 ? "group holds" : "groups hold"} at least {minStudies} studies with the chosen covariates held fixed.
            </p>
          )}
        </div>
        {q.isLoading ? (
          <p className="mt-8 text-muted-foreground" role="status">
            Reading the curated designs…
          </p>
        ) : q.isError || !r ? (
          <p className="mt-8 text-muted-foreground" role="alert">
            This list is not available right now.{" "}
            <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => q.refetch()}>
              Try again
            </button>
          </p>
        ) : (
          <>
            {r.groups.length > 0 ? (
              KINDS.filter((k) => r.groups.some((g) => (g.kind ?? "biology") === k.kind)).map((k) => (
                <section key={k.kind} className="mt-8 max-w-3xl" aria-labelledby={`kind-${k.kind}`}>
                  <h2 id={`kind-${k.kind}`} className="text-[15px] font-semibold text-foreground">
                    {k.title}
                  </h2>
                  <p className="mt-1 text-[13px] text-muted-foreground">{k.about}</p>
                  <ol className="mt-3 space-y-3" aria-label={k.title}>
                    {r.groups
                      .filter((g) => (g.kind ?? "biology") === k.kind)
                      .map((g) => (
                        <GroupRow key={g.key} g={g} hold={hold} />
                      ))}
                  </ol>
                </section>
              ))
            ) : (
              <p className="mt-8 text-muted-foreground">No comparison recurs with these settings. {hold.length ? "Hold fewer covariates fixed" : "Lower the number of studies"}.</p>
            )}
            {r.totals.groups > r.groups.length && (
              <p className="mt-3 max-w-3xl text-[13px] text-muted-foreground">
                The first {fmtInt(r.groups.length)} of {fmtInt(r.totals.groups)}: biology first, then technical, then against the rest; most studies first within each.
              </p>
            )}
            <div className="mt-8 max-w-3xl space-y-1 text-[13px] text-muted-foreground">
              {r.notes.map((n) => (
                <p key={n}>{n}</p>
              ))}
            </div>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default RecurringContrasts;
