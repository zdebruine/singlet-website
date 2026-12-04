/**
 * Grab cells: a filter over the atlas (cell type, tissue, disease, study, sex, ancestry) with live counts, saved as a named group
 * (a `cells` handle: the filter itself). A curated contrast fills two groups at once, one per arm, optionally narrowed to a cell type.
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { askCells, clausesOf, tidy, whereOf, type CellAnswer, type Clause } from "@/integrations/api/cells";
import type { Group } from "@/lib/groups";
import { fmtInt } from "@/lib/catalog-display";

const FIELDS: { field: string; label: string; placeholder: string }[] = [
  { field: "cell_type", label: "Cell type", placeholder: "T cell, CL:0000236, macrophage" },
  { field: "tissue", label: "Tissue", placeholder: "lung, blood" },
  { field: "disease", label: "Disease", placeholder: "normal, COVID-19, pulmonary fibrosis" },
  { field: "study", label: "Study", placeholder: "GSE135893" },
  { field: "sex", label: "Sex", placeholder: "female, male" },
  { field: "ancestry", label: "Ancestry", placeholder: "European, African" },
];

type Draft = Record<string, string>;

const split = (s: string) => s.split(/\s*[|;]\s*|\s*,\s*(?![^()]*\))/).map((x) => x.trim()).filter(Boolean);

/** The draft fields as a filter. Commas inside a Cell Ontology label ("CD8-positive, alpha-beta T cell") are kept: use | to give several. */
function draftWhere(d: Draft): unknown {
  const clauses: Clause[] = [];
  for (const { field } of FIELDS) {
    const raw = (d[field] ?? "").trim();
    if (!raw) continue;
    const any = field === "cell_type" ? raw.split(/\s*\|\s*/).filter(Boolean) : split(raw);
    if (any.length) clauses.push({ field, any, not: false });
  }
  return whereOf(clauses);
}

export interface Contrast {
  id: string;
  study: string;
  title: string | null;
  factor_type: string;
  test: string;
  reference: string;
  grade: string;
  n_test: number;
  n_reference: number;
}

function useDebounced<T>(v: T, ms: number): T {
  const [x, setX] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setX(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return x;
}

export function CellsPanel({ groups, onAdd, onRemove, onRename }: { groups: Group[]; onAdd: (g: { name: string; where: unknown; cells: number }[]) => void; onRemove: (id: string) => void; onRename: (id: string, name: string) => void }) {
  const [draft, setDraft] = useState<Draft>({});
  const where = useMemo(() => draftWhere(draft), [draft]);
  const dWhere = useDebounced(where, 450);
  const [answer, setAnswer] = useState<CellAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("");

  useEffect(() => {
    if (!dWhere) {
      setAnswer(null);
      setErr(null);
      return;
    }
    const ac = new AbortController();
    setBusy(true);
    askCells({ where: dWhere, ai: false, limit: 5 }, ac.signal)
      .then((a) => {
        setAnswer(a);
        setErr(null);
      })
      .catch((e: Error) => !ac.signal.aborted && setErr(e.message))
      .finally(() => !ac.signal.aborted && setBusy(false));
    return () => ac.abort();
  }, [dWhere]);

  const suggestName = () => {
    const c = clausesOf(where) ?? [];
    return c.map((x) => x.any.map(tidy).join(" or ")).join(", ").slice(0, 60) || "Group";
  };

  const save = () => {
    if (!where || !answer) return;
    onAdd([{ name: name.trim() || suggestName(), where, cells: answer.totals.cells }]);
    setName("");
  };

  const facetChips = (field: string) => (answer?.facets[field] ?? []).filter((v) => v.cells > 0).slice(0, 5);

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="cells-h">
        <h2 id="cells-h" className="text-base font-semibold mb-2" style={{ fontSize: 15, lineHeight: "22px" }}>
          Cells
        </h2>
        <div className="grid gap-2">
          {FIELDS.map((f) => (
            <label key={f.field} className="grid gap-1 text-[13px]">
              <span className="text-muted-foreground">{f.label}</span>
              <input
                className="h-8 rounded-md border border-input bg-background px-2 text-[13px]"
                placeholder={f.placeholder}
                value={draft[f.field] ?? ""}
                onChange={(e) => setDraft({ ...draft, [f.field]: e.target.value })}
              />
              {f.field !== "study" && !draft[f.field] && facetChips(f.field).length > 0 && (
                <span className="flex flex-wrap gap-1">
                  {facetChips(f.field).map((v) => (
                    <button key={v.value} type="button" className="rounded-full border border-border px-2 py-0.5 text-[11px] hover:bg-accent" onClick={() => setDraft({ ...draft, [f.field]: v.label ?? v.value })}>
                      {tidy(v.label ?? v.value)} · {fmtInt(v.cells)}
                    </button>
                  ))}
                </span>
              )}
            </label>
          ))}
        </div>
        <div className="mt-3 rounded-md bg-muted px-3 py-2 text-[13px]" aria-live="polite">
          {busy ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Counting
            </span>
          ) : err ? (
            <span className="text-destructive">{err}</span>
          ) : answer ? (
            <span>
              <strong>{fmtInt(answer.totals.cells)}</strong> cells in {fmtInt(answer.totals.samples)} samples of {fmtInt(answer.totals.studies)} studies
            </span>
          ) : (
            <span className="text-muted-foreground">Set any field to count cells across the atlas.</span>
          )}
        </div>
        <div className="mt-2 flex gap-2">
          <input className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-[13px]" placeholder={where ? suggestName() : "Group name"} value={name} onChange={(e) => setName(e.target.value)} aria-label="Group name" />
          <button type="button" className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-50" disabled={!answer || !answer.totals.cells} onClick={save}>
            <Plus className="h-3.5 w-3.5" /> Save group
          </button>
        </div>
      </section>

      <ContrastPicker baseCellType={draft.cell_type ?? ""} onPick={onAdd} />

      <section aria-labelledby="groups-h">
        <h2 id="groups-h" className="mb-2" style={{ fontSize: 15, lineHeight: "22px" }}>
          Groups
        </h2>
        {groups.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Save two groups to compare them. The first is the test group, the second the reference.</p>
        ) : (
          <ol className="grid gap-1.5">
            {groups.map((g, i) => (
              <li key={g.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-[13px]">
                <span className="text-muted-foreground w-4">{i === 0 ? "A" : i === 1 ? "B" : i + 1}</span>
                <input className="min-w-0 flex-1 bg-transparent" value={g.name} onChange={(e) => onRename(g.id, e.target.value)} aria-label={`Name of group ${i + 1}`} />
                <span className="text-muted-foreground tabular-nums">{fmtInt(g.cells)}</span>
                <button type="button" aria-label={`Remove ${g.name}`} onClick={() => onRemove(g.id)} className="text-muted-foreground hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function ContrastPicker({ baseCellType, onPick }: { baseCellType: string; onPick: (g: { name: string; where: unknown; cells: number }[]) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 350);
  const [list, setList] = useState<Contrast[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    fetch(`/api/workspace/contrasts?limit=12${dq ? `&q=${encodeURIComponent(dq)}` : ""}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((j: { contrasts?: Contrast[] }) => setList(j.contrasts ?? []))
      .catch(() => undefined);
    return () => ac.abort();
  }, [dq, open]);

  const pick = async (c: Contrast) => {
    setBusy(c.id);
    setErr(null);
    try {
      const r = await fetch(`/api/workspace/contrasts/${encodeURIComponent(c.id)}`);
      const j = (await r.json()) as { test_samples?: string[]; reference_samples?: string[]; message?: string };
      if (!r.ok || !j.test_samples) throw new Error(j.message ?? "The contrast could not be read.");
      if (j.test_samples.length < 2 || (j.reference_samples ?? []).length < 2) throw new Error("This contrast has fewer than two published samples in an arm.");
      const cellClause = baseCellType.trim() ? [{ field: "cell_type", any: baseCellType.split(/\s*\|\s*/).filter(Boolean), not: false }] : [];
      const mk = (samples: string[]) => whereOf([...cellClause, { field: "sample", any: samples, not: false }]);
      const ct = baseCellType.trim() ? `${tidy(baseCellType.trim())}, ` : "";
      const [a, b] = await Promise.all([askCells({ where: mk(j.test_samples), ai: false, limit: 1 }), askCells({ where: mk(j.reference_samples!), ai: false, limit: 1 })]);
      onPick([
        { name: `${ct}${c.test}`.slice(0, 60), where: mk(j.test_samples), cells: a.totals.cells },
        { name: `${ct}${c.reference}`.slice(0, 60), where: mk(j.reference_samples!), cells: b.totals.cells },
      ]);
      setOpen(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="contrast-h">
      <h2 id="contrast-h" className="mb-1" style={{ fontSize: 15, lineHeight: "22px" }}>
        Curated contrast
      </h2>
      <p className="mb-2 text-[12px] text-muted-foreground">Fills two groups from a study's design{baseCellType.trim() ? `, limited to ${tidy(baseCellType.trim())}` : ""}.</p>
      <input className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px]" placeholder="fibrosis, asthma, GSE135893" value={q} onFocus={() => setOpen(true)} onChange={(e) => setQ(e.target.value)} aria-label="Find a curated contrast" />
      {err && <p className="mt-1 text-[12px] text-destructive">{err}</p>}
      {open && (
        <ul className="mt-1 max-h-64 overflow-auto rounded-md border border-border">
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" className="w-full px-2 py-1.5 text-left text-[12.5px] hover:bg-accent disabled:opacity-60" disabled={!!busy} onClick={() => pick(c)}>
                <span className="font-medium">
                  {c.test} vs {c.reference}
                </span>
                <span className="block text-muted-foreground">
                  {c.study} · {c.factor_type} · {c.n_test} v {c.n_reference} {busy === c.id ? "· reading…" : ""}
                </span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="px-2 py-1.5 text-[12px] text-muted-foreground">No contrast matches.</li>}
        </ul>
      )}
    </section>
  );
}
