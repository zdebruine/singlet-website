import { useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { clausesOf, fetchExport, type CellAnswer, type Clause } from "@/integrations/api/cells";
import { fmtBytes, fmtInt } from "@/lib/catalog-display";
import { bundleReadme, FILE_CELLS, promptFor, pythonFor, rFor } from "@/lib/cell-code";
import { checkGroups, type Finding } from "@/lib/contrast";
import type { Group } from "@/lib/groups";
import { describeCells } from "@/lib/reply";
import { readStoredZip, safeName, writeStoredZip, type ZipEntry } from "@/lib/zip";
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
          <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-background" aria-hidden="true">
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
}: {
  groups: Group[];
  /** The answer for each group's filter, in the same order; undefined while it loads. */
  answers: (CellAnswer | undefined)[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onOpen: (g: Group) => void;
  /** Add a condition to every group. */
  onMatch: (clause: Clause, said: string) => void;
  onClear: () => void;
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

  const download = async () => {
    setBusy(true);
    const t0 = performance.now();
    try {
      const entries: ZipEntry[] = [];
      const rows: { name: string; folder: string; cells: number; matching: number; described: string; where: unknown }[] = [];
      const taken = new Set<string>();
      for (const [i, g] of groups.entries()) {
        if (cellsOf(i) === 0) continue;
        setNote(`Fetching ${g.name} (${i + 1} of ${groups.length})…`);
        const file = await fetchExport(g.where, { maxCells: Math.min(amount, FILE_CELLS, cellsOf(i)), genes });
        let folder = safeName(g.name);
        for (let n = 2; taken.has(folder); n++) folder = `${safeName(g.name)}_${n}`;
        taken.add(folder);
        // the data files only: the bundle has one note of its own for all the groups
        for (const e of readStoredZip(new Uint8Array(await file.blob.arrayBuffer()))) if (e.name.endsWith(".gz")) entries.push({ name: `${folder}/${e.name.split("/").pop()}`, data: e.data });
        rows.push({ name: g.name, folder, cells: file.cells, matching: cellsOf(i), described: described(i), where: g.where });
      }
      if (!rows.length) throw new Error("None of the groups has any cells to download.");
      const text = new TextEncoder();
      const tsv = ["group\tfolder\tcells\tmatching_cells\tdescription\tfilter", ...rows.map((r) => [r.name, r.folder, r.cells, r.matching, r.described, JSON.stringify(r.where)].join("\t"))].join("\n");
      entries.push({ name: "groups.tsv", data: text.encode(`${tsv}\n`) }, { name: "README.txt", data: text.encode(bundleReadme(rows, new Date())) });
      const blob = writeStoredZip(entries);
      saveBlob(blob, several ? "singlet-comparison.zip" : `singlet-${rows[0].folder}.zip`);
      setNote(`${rows.map((r) => `${fmtInt(r.cells)} ${r.name}`).join(", ")} cells: ${fmtBytes(blob.size)} in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The download failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside id="get" aria-label={several ? "Your comparison" : "Your group"} className="scroll-mt-20 self-start rounded-[14px] bg-[var(--band)] p-6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="lp-h3">{several ? "Your comparison" : "Your group"}</h2>
        <button type="button" onClick={onClear} className="lp-tool">
          Start over
        </button>
      </div>
      <ul className="mt-2">
        {groups.map((g, i) => (
          <li key={g.id} className={i > 0 ? "border-t lp-hair" : undefined}>
            <div className="py-3">
              <input
                type="text"
                value={g.name}
                onChange={(e) => onRename(g.id, e.target.value)}
                aria-label={`Name of group ${i + 1}`}
                title="Rename this group"
                placeholder="Name this group"
                maxLength={48}
                spellCheck={false}
                className="-mx-1.5 h-8 w-full rounded-[6px] bg-transparent px-1.5 text-[16px] font-semibold underline decoration-[var(--tile-3)] decoration-dotted decoration-2 underline-offset-[6px] placeholder:font-normal placeholder:text-muted-foreground hover:bg-background focus:bg-background focus:no-underline focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              />
              <p className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground tabular">
                {answers[i] ? `${fmtInt(cellsOf(i))} cells` : "Counting…"} · {described(i)}
              </p>
              <p className="mt-1 flex gap-4">
                <button type="button" onClick={() => onOpen(g)} className="lp-tool" aria-label={`Open ${g.name} to narrow it`}>
                  Open
                </button>
                <button type="button" onClick={() => onRemove(g.id)} className="lp-tool" aria-label={`Remove ${g.name}`}>
                  Remove
                </button>
              </p>
            </div>
          </li>
        ))}
      </ul>
      {!several && <p className="border-t pt-3 text-[14.5px] leading-relaxed text-muted-foreground lp-hair">Ask for another set of cells and keep it too. Two groups make a comparison, and the search will tell you what else differs between them.</p>}

      {several && (
        <section aria-label="What else differs" className="mt-2 border-t pt-4 lp-hair">
          <h3 className="text-[15px] font-semibold">Besides what you are comparing</h3>
          {!ready ? (
            <p className="mt-1.5 text-[14.5px] text-muted-foreground">Checking the groups against each other…</p>
          ) : groups.some((_, i) => cellsOf(i) === 0) ? (
            <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted-foreground">One of the groups has no cells. Open it and take a condition away, or remove it.</p>
          ) : findings.length === 0 ? (
            <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted-foreground">Nothing else that the studies recorded differs much between these groups: tissue, assay, sex, treatment and the studies themselves are alike.</p>
          ) : (
            <ul className="mt-1">
              {findings.map((f) => (
                <li key={`${f.kind}-${f.field ?? ""}`} className="py-3 [&+li]:border-t [&+li]:border-[var(--hair)]">
                  <p className="text-[14.5px] leading-relaxed">{f.text}</p>
                  <Shares finding={f} />
                  {f.fix && (
                    <button type="button" onClick={() => onMatch(f.fix!.clause, f.fix!.label)} className="lp-btn-quiet mt-3 !h-9 !px-3.5 !text-[14px]">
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
        <h3 className="text-[15px] font-semibold">{several ? "Take the groups together" : "Take these cells"}</h3>
        <FormChoice form={form} onChange={setForm} />
        <p className="mt-4 text-[14px] text-muted-foreground">{several ? "Cells from each group" : "How many"}</p>
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="How many cells">
          {AMOUNTS.map((n) => (
            <button key={n} type="button" aria-pressed={amount === n} onClick={() => setAmount(n)} className="lp-pill tabular">
              {fmtInt(n)}
            </button>
          ))}
        </div>
        {several && smallest > 0 && smallest < amount && <p className="mt-2 text-[13.5px] text-muted-foreground tabular">The smallest group has {fmtInt(smallest)} cells, so it gives all of them.</p>}

        {form === "files" && (
          <div className="mt-4">
            <label htmlFor="group-genes" className="block text-[14px] text-muted-foreground">
              Only these genes (optional)
            </label>
            <input
              id="group-genes"
              type="text"
              value={genesText}
              onChange={(e) => setGenesText(e.target.value)}
              placeholder="CD8A, GZMB, FOXP3"
              autoComplete="off"
              spellCheck={false}
              className="mt-2 h-11 w-full rounded-[8px] bg-background px-3.5 font-mono text-[14px] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
            <button type="button" onClick={download} disabled={busy} className="lp-btn-primary mt-4 w-full">
              {busy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
              {several ? "Download the groups as one file" : "Download"}
            </button>
            <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground" aria-live="polite">
              {note ?? (several ? "One zip with a folder of standard matrix files per group, and a table that says what each group is. Scanpy and Seurat open each folder as it is." : "A zip of standard matrix files. Scanpy and Seurat open it as it is.")}
            </p>
          </div>
        )}
        {form === "python" && (
          <div className="mt-4">
            <p className="text-[14.5px] leading-relaxed text-muted-foreground">{several ? "Every group in one AnnData, with a column that says which group each cell is in." : "These cells as AnnData."}</p>
            <CodeToCopy code={pythonFor(sets, amount)} label="the Python code" />
          </div>
        )}
        {form === "r" && (
          <div className="mt-4">
            <p className="text-[14.5px] leading-relaxed text-muted-foreground">{several ? "One SingleCellExperiment per group, in a named list." : "These cells as a SingleCellExperiment."}</p>
            <CodeToCopy code={rFor(sets, amount)} label="the R code" />
          </div>
        )}
        {form === "assistant" && <AssistantWay prompt={promptFor(groups.map((g, i) => ({ name: g.name, described: described(i) })), amount)} />}
      </section>
    </aside>
  );
}

export default Comparison;
