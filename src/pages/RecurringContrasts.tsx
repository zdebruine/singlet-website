import { useState } from "react";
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
import type { Covariate, RecurringGroup, RecurringResult } from "../../functions/_shared/cells/contrast";

type Detail = RecurringResult["detail"];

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
    <table className="mt-2 w-full text-[13.5px]">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="py-1 pr-3 font-normal">Covariate</th>
          <th className="py-1 pr-3 font-normal">Across the studies</th>
          <th className="py-1 font-normal">Values (studies)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.field} className="border-t lp-hair align-top">
            <td className="py-1 pr-3">{labelOf(c.field)}</td>
            <td className="py-1 pr-3">{c.match === "held" ? "held fixed" : c.match === "all" ? "the same" : "differs"}</td>
            <td className="py-1 text-muted-foreground">
              {c.values.map((v) => `${v.value} (${v.studies})`).join(", ")}
              {c.recorded_studies < g.studies && <span> · recorded in {c.recorded_studies} of {g.studies}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function GroupRow({ g, hold }: { g: RecurringGroup; hold: Covariate[] }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { clear, add } = useGroups();
  const detail = useQuery({ queryKey: ["recurring-detail", g.key, hold.join(",")], queryFn: ({ signal }) => fetchRecurring(hold, g.studies, g.key, signal), enabled: open, staleTime: 300_000, retry: false });
  const d: Detail = detail.data?.detail;
  const compare = () => {
    if (!g.where) return;
    clear();
    add([
      { name: g.test.slice(0, 48), where: g.where.a, cells: g.cells.test },
      { name: g.reference.slice(0, 48), where: g.where.b, cells: g.cells.reference },
    ]);
    navigate("/search");
  };
  return (
    <li className="surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="min-w-0 text-[16px] font-semibold leading-snug">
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
        {g.members.slice(0, 8).map((m, i) => (
          <span key={m.contrast_id}>
            {i > 0 && ", "}
            <Link to={`/study/${m.gse_id}`} className="text-primary underline underline-offset-2">
              {m.gse_id}
            </Link>
          </span>
        ))}
        {g.members.length > 8 && <span className="text-muted-foreground"> and {g.members.length - 8} more</span>}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className="sc-action" disabled={!g.where} onClick={compare}>
          Compare these cells
        </button>
        <button type="button" className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight size={14} className={open ? "rotate-90 transition-transform" : "transition-transform"} aria-hidden="true" />
          What matches and what differs
        </button>
      </div>
      {open && (
        <div className="mt-2 text-[14px]">
          <Components g={g} />
          {g.variants.test.length + g.variants.reference.length > 2 && (
            <p className="mt-2 text-[13px] text-muted-foreground">
              Written as: {g.variants.test.join(" / ")} vs {g.variants.reference.join(" / ")}
            </p>
          )}
          <p className="mt-3 font-medium">Between its test and reference cells</p>
          {detail.isLoading ? (
            <p className="text-muted-foreground">Checking…</p>
          ) : d && d.differences.length ? (
            <ul className="mt-1 space-y-0.5 text-[13.5px]">
              {d.differences.map((x) => (
                <li key={x.field}>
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
  const [minStudies, setMinStudies] = useState(2);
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
            <input type="number" min={2} max={50} value={minStudies} onChange={(e) => setMinStudies(Math.max(2, Number(e.target.value) || 2))} className="h-8 w-16 rounded border bg-background px-2" />
            studies
          </label>
          {r && (
            <p className="mt-4 text-[14px] text-muted-foreground">
              {fmtInt(r.totals.curated_contrasts)} curated contrasts in {fmtInt(r.totals.studies_with_contrast)} studies make {fmtInt(r.totals.distinct_contrasts)} distinct comparisons; {fmtInt(r.totals.recurring_contrasts)} of them
              recur, and {fmtInt(r.totals.groups)} {r.totals.groups === 1 ? "group holds" : "groups hold"} at least {minStudies} studies with the chosen covariates held fixed.
            </p>
          )}
        </div>
        {q.isLoading ? (
          <p className="mt-8 text-muted-foreground">Reading the curated designs…</p>
        ) : q.isError || !r ? (
          <p className="mt-8 text-muted-foreground">This list is not available right now.</p>
        ) : (
          <>
            <ol className="mt-8 max-w-3xl space-y-3">
              {r.groups.map((g) => (
                <GroupRow key={g.key} g={g} hold={hold} />
              ))}
            </ol>
            {r.groups.length === 0 && <p className="mt-8 text-muted-foreground">No comparison recurs with these settings. Hold fewer covariates fixed.</p>}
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
