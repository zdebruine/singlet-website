import { useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { clausesOf, fetchGroupExport, type CellAnswer, type Clause } from "@/integrations/api/cells";
import { fmtBytes, fmtInt } from "@/lib/catalog-display";
import { FILE_CELLS, promptFor, pythonFor, rFor } from "@/lib/cell-code";
import { checkGroups, type Finding } from "@/lib/contrast";
import { groupColor, MAX_GROUPS, type Group } from "@/lib/groups";
import { groupBundle } from "@/lib/group-bundle";
import { describeCells } from "@/lib/reply";
import { writeStoredZip } from "@/lib/zip";
import { ContrastDesign } from "./ContrastDesign";
import { AMOUNTS, AssistantWay, CodeToCopy, FormChoice, saveBlob, type Form } from "./GetCells";

/** How a group's cells divide on a field that differs between groups: a thin bar, largest part first. */
function Shares({ finding }: { finding: Finding }) {
  if (!finding.shares) return null;
  return (
    <ul className="mt-2.5 space-y-2.5">
      {finding.shares.map((s) => (
        <li key={s.name} className="text-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-medium" title={s.name}>
              {s.name}
            </span>
            <span className="shrink-0 text-muted-foreground tabular">{s.parts.map((p) => `${p.label} ${p.pct}%`).join(" · ")}</span>
          </div>
          <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-[var(--bar-track)]" aria-hidden="true">
            {s.parts.map((p, i) => (
              <span key={p.label} style={{ width: `${p.pct}%`, background: `color-mix(in srgb, var(--bar-strong) ${[100, 55, 28][i] ?? 20}%, var(--band))` }} />
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The groups a visitor has kept, as one thing: name them, see what differs between them besides what is being
 * compared, even that out with one click, and take the same number of cells from each in one download.
 */
export function Comparison({
  groups,
  answers,
  onRename,
  onRemove,
  onOpen,
  onMatch,
  onClear,
  onAdd,
  onSet,
}: {
  groups: Group[];
  /** The answer for each group's filter, in the same order; undefined while it loads. */
  answers: (CellAnswer | undefined)[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  /** Open a group's filter to narrow it; left out where no page reads a filter (the Open button is not shown). */
  onOpen?: (g: Group) => void;
  /** Add a condition to every group. */
  onMatch: (clause: Clause, said: string) => void;
  onClear: () => void;
  /** Add a group (a suggested or matched control). */
  onAdd?: (d: { name: string; where: unknown }) => void;
  /** Replace the groups (a curated contrast, or the groups kept to the studies that hold both). */
  onSet?: (d: { name: string; where: unknown }[]) => void;
}) {
  const [form, setForm] = useState<Form>("files");
  const [amount, setAmount] = useState(5000);
  const [genesText, setGenesText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const ready = answers.every(Boolean);
  const cellsOf = (i: number) => answers[i]?.totals.cells ?? groups[i].cells;
  const described = (i: number) => describeCells(answers[i] ?? null, clausesOf(groups[i].where) ?? []);
  const findings = useMemo(() => (ready && groups.length > 1 ? checkGroups(groups.map((g, i) => ({ name: g.name, where: g.where, answer: answers[i]! }))) : []), [ready, groups, answers]);
  const smallest = Math.min(...groups.map((_, i) => cellsOf(i)));
  const genes = genesText.split(/[\s,;]+/).map((g) => g.trim()).filter(Boolean).slice(0, 200);
  const sets = groups.map((g) => ({ name: g.name, where: g.where }));
  const several = groups.length > 1;

  // Every group in one file: one matrix, a group and a study column per cell, and a README that defines each group. The
  // file holds 10,000 cells, shared between the groups.
  const perGroup = Math.min(amount, Math.floor(FILE_CELLS / groups.length));
  const download = async () => {
    setBusy(true);
    const t0 = performance.now();
    try {
      const sets = groups.map((g, i) => ({ name: g.name.trim() || `Group ${i + 1}`, where: g.where })).filter((_, i) => cellsOf(i) > 0);
      if (!sets.length) throw new Error("None of the groups has any cells to download.");
      setNote(`Fetching ${sets.length === 1 ? sets[0].name : `${sets.length} groups`}…`);
      const file = await fetchGroupExport(sets, { maxCells: perGroup, genes });
      setNote("Packing the groups into one file…");
      const bundle = await groupBundle(file.bytes);
      const blob = writeStoredZip(bundle.entries);
      saveBlob(blob, several ? "singlet-groups.zip" : "singlet-group.zip");
      setNote(`${bundle.groups.map((g) => `${fmtInt(g.exported_cells)} ${g.name}`).join(", ")} cells: ${fmtBytes(blob.size)} in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The download failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside id="get" aria-label={several ? "Your comparison" : "Your group"} className="sc-panel sc-panel-split">
      <div className="sc-panel-body">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="sc-panel-h">{several ? "Your comparison" : "Your group"}</h2>
          <button type="button" onClick={onClear} className="lp-tool">
            Start over
          </button>
        </div>
        <ul className="mt-2">
          {groups.map((g, i) => (
            <li key={g.id} className={i > 0 ? "border-t lp-hair" : undefined}>
              <div className="relative py-2.5 pl-5">
                <span className="lp-dot absolute left-0 top-[21px]" style={{ "--tag": groupColor(i) } as React.CSSProperties} aria-hidden="true" />
                <input
                  type="text"
                  value={g.name}
                  onChange={(e) => onRename(g.id, e.target.value)}
                  aria-label={`Name of group ${i + 1}`}
                  title="Rename this group"
                  placeholder="Name this group"
                  maxLength={48}
                  spellCheck={false}
                  className="-mx-1.5 h-8 w-full rounded-[6px] bg-transparent px-1.5 text-[16px] font-semibold underline decoration-[var(--tile-3)] decoration-dotted decoration-2 underline-offset-[6px] placeholder:font-normal placeholder:text-muted-foreground hover:bg-[var(--bar-track)] focus:bg-[var(--bar-track)] focus:no-underline focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                />
                <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground tabular" title={described(i)}>
                  {answers[i] ? `${fmtInt(cellsOf(i))} cells` : "Counting…"}
                </p>
                <p className="flex gap-4">
                  {onOpen && (
                    <button type="button" onClick={() => onOpen(g)} className="lp-tool !h-7 !text-[13px]" aria-label={`Open ${g.name} to narrow it`}>
                      Open
                    </button>
                  )}
                  <button type="button" onClick={() => onRemove(g.id)} className="lp-tool !h-7 !text-[13px]" aria-label={`Remove ${g.name}`}>
                    Remove
                  </button>
                </p>
              </div>
            </li>
          ))}
        </ul>
        {groups.length >= MAX_GROUPS && <p className="border-t pt-3 text-[13.5px] text-muted-foreground lp-hair">{MAX_GROUPS} groups at most.</p>}

        {onAdd && onSet && <ContrastDesign groups={groups} onAdd={onAdd} onSet={onSet} />}

        {several && (
          <section aria-label="What else differs" className="mt-2 border-t pt-4 lp-hair">
            <h3 className="text-[14.5px] font-semibold">Other differences</h3>
            {!ready ? (
              <p className="mt-1.5 text-[14px] text-muted-foreground">Checking…</p>
            ) : groups.some((_, i) => cellsOf(i) === 0) ? (
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">One group has no cells.</p>
            ) : findings.length === 0 ? (
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">None in tissue, assay, sex, treatment or study.</p>
            ) : (
              <ul className="mt-1">
                {findings.map((f) => (
                  <li key={`${f.kind}-${f.field ?? ""}`} className="py-3 [&+li]:border-t [&+li]:border-[var(--hair)]">
                    <p className="text-[14px] leading-relaxed">{f.text}</p>
                    <Shares finding={f} />
                    {f.fix && (
                      <button type="button" onClick={() => onMatch(f.fix!.clause, f.fix!.label)} className="sc-action mt-2.5">
                        {f.fix.label}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-label="Take the cells" className="mt-2 border-t pt-4 lp-hair">
          <h3 className="text-[14.5px] font-semibold">Download</h3>
          <FormChoice form={form} onChange={setForm} />
          <p className="mt-4 text-[13.5px] text-muted-foreground">{several ? "Cells per group" : "How many"}</p>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="How many cells">
            {AMOUNTS.map((n) => (
              <button key={n} type="button" aria-pressed={amount === n} onClick={() => setAmount(n)} className="lp-pill tabular">
                {fmtInt(n)}
              </button>
            ))}
          </div>
          {several && smallest > 0 && smallest < amount && <p className="mt-2 text-[13px] text-muted-foreground tabular">Smallest group: {fmtInt(smallest)}.</p>}
          {form === "files" && perGroup < amount && <p className="mt-2 text-[13px] text-muted-foreground tabular">File: {fmtInt(perGroup)} per group. Python and R: {fmtInt(amount)}.</p>}

          {form === "files" && (
            <div className="mt-4">
              <label htmlFor="group-genes" className="block text-[13.5px] text-muted-foreground">
                Genes (optional)
              </label>
              <input
                id="group-genes"
                type="text"
                value={genesText}
                onChange={(e) => setGenesText(e.target.value)}
                placeholder="CD8A, GZMB, FOXP3"
                autoComplete="off"
                spellCheck={false}
                className="mt-2 h-10 w-full rounded-[10px] bg-[var(--bar-track)] px-3.5 font-mono text-[14px] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              />
            </div>
          )}
          {form === "python" && (
            <div className="mt-4">
              <p className="text-[14px] leading-relaxed text-muted-foreground">{several ? "AnnData with group and study columns." : "AnnData."}</p>
              <CodeToCopy code={pythonFor(sets, amount)} label="the Python code" />
            </div>
          )}
          {form === "r" && (
            <div className="mt-4">
              <p className="text-[14px] leading-relaxed text-muted-foreground">{several ? "SingleCellExperiment with a group column." : "SingleCellExperiment."}</p>
              <CodeToCopy code={rFor(sets, amount)} label="the R code" />
            </div>
          )}
          {form === "assistant" && <AssistantWay prompt={promptFor(groups.map((g, i) => ({ name: g.name, described: described(i) })), amount)} />}
        </section>
      </div>
      {/* the button stays in view while the rest of the panel scrolls (.sc-panel-split) */}
      {form === "files" && (
        <div className="sc-panel-foot mt-4">
          <button type="button" onClick={download} disabled={busy} className="lp-btn-primary w-full">
            {busy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
            {several ? "Download as one file" : "Download"}
          </button>
          <p className="mt-2.5 text-[13.5px] leading-relaxed text-muted-foreground" aria-live="polite">
            {note ?? "One zip, each cell with its group and study. Each group is sampled across its own studies."}
          </p>
        </div>
      )}
    </aside>
  );
}

export default Comparison;
