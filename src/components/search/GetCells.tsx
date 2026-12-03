import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Copy, Download, Loader2 } from "lucide-react";
import { fetchExport, geneSummary, tidy, type CellAnswer, type GeneSummary } from "@/integrations/api/cells";
import { fmtBytes, fmtInt } from "@/lib/catalog-display";
import { FILE_CELLS, promptFor, pythonFor, rFor } from "@/lib/cell-code";
import { cn } from "@/lib/utils";

export type Form = "files" | "python" | "r" | "assistant";
export const FORMS: [Form, string][] = [
  ["files", "Files"],
  ["python", "Python"],
  ["r", "R"],
  ["assistant", "Assistant"],
];
export const AMOUNTS = [1000, 5000, 10000];

/** Hand the browser a file to save. */
export function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" onClick={() => void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))} className={cn("lp-tool", className)} aria-label={`Copy ${label}`}>
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** Code to paste, with a way to copy it. */
export function CodeToCopy({ code, label }: { code: string; label: string }) {
  return (
    <>
      <pre className="lp-codeblock mt-3 max-h-[340px] text-[12.5px]" tabIndex={0} aria-label={label}>
        {code}
      </pre>
      <div className="mt-1 flex justify-end">
        <CopyButton text={code} label={label} />
      </div>
    </>
  );
}

export function FormChoice({ form, onChange }: { form: Form; onChange: (f: Form) => void }) {
  return (
    <div role="group" aria-label="How to take them" className="mt-4 flex flex-wrap gap-1.5">
      {FORMS.map(([f, name]) => (
        <button key={f} type="button" aria-pressed={form === f} onClick={() => onChange(f)} className="lp-pill">
          {name}
        </button>
      ))}
    </div>
  );
}

/** What to do in an assistant: the words to paste, and where the connector is set up. */
export function AssistantWay({ prompt }: { prompt: string }) {
  return (
    <div className="mt-5">
      <p className="text-[14.5px] leading-relaxed text-muted-foreground">With the singlet.bio connector in your AI workspace, paste this into a conversation:</p>
      <p className="mt-3 whitespace-pre-wrap rounded-[10px] bg-background px-3.5 py-3 text-[14.5px] leading-relaxed">{prompt}</p>
      <div className="mt-1 flex items-center justify-between">
        <Link to="/#connector" className="lp-link text-[14px]">
          Install the connector <ArrowRight size={15} aria-hidden="true" />
        </Link>
        <CopyButton text={prompt} label="the words to paste" />
      </div>
    </div>
  );
}

/**
 * "Get these cells", for one set: how many, optionally which genes, and in what form. With genes named, "Compare first"
 * shows how each is expressed by cell type in a few seconds: the quick test before a download.
 */
export function GetCells({ answer, described, wanted }: { answer: CellAnswer; described: string; wanted?: number | null }) {
  const where = answer.query.where;
  const total = answer.totals.cells;
  const start = (n?: number | null) => Math.min(n && n > 0 ? n : 5000, total);
  const [form, setForm] = useState<Form>("files");
  const [amount, setAmount] = useState(start(wanted));
  const [genesText, setGenesText] = useState("");
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [look, setLook] = useState<GeneSummary | null>(null);
  const [looking, setLooking] = useState(false);
  // A new answer starts a new download.
  useEffect(() => {
    setNext(null);
    setNote(null);
    setLook(null);
    setAmount(start(wanted));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where, total, wanted]);

  const genes = genesText.split(/[\s,;]+/).map((g) => g.trim()).filter(Boolean).slice(0, 200);
  const choices = [...new Set([...AMOUNTS.filter((n) => n < total), ...(total <= FILE_CELLS ? [total] : []), ...(amount > FILE_CELLS || !AMOUNTS.includes(amount) ? [amount] : [])])].sort((a, b) => a - b);
  const perFile = Math.min(amount, FILE_CELLS);

  const download = async () => {
    setBusy(true);
    setNote(null);
    const t0 = performance.now();
    try {
      const file = await fetchExport(where, { maxCells: perFile, genes, from: next });
      saveBlob(file.blob, file.name);
      setNext(file.next);
      setNote(`${fmtInt(file.cells)} cells, ${fmtBytes(file.blob.size)}, in ${((performance.now() - t0) / 1000).toFixed(1)} s.${file.next && amount > file.cells ? " There are more: download the next file to continue." : ""}`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The download failed.");
    } finally {
      setBusy(false);
    }
  };

  const quickLook = async () => {
    setLooking(true);
    setNote(null);
    try {
      setLook(await geneSummary(where, genes.slice(0, 8)));
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The comparison failed.");
    } finally {
      setLooking(false);
    }
  };

  return (
    <aside id="get" aria-label="Get these cells" className="scroll-mt-20 self-start rounded-[14px] bg-[var(--band)] p-6 lg:sticky lg:top-20">
      <h2 className="lp-h3">Get these cells</h2>
      <FormChoice form={form} onChange={setForm} />

      <p className="mt-5 text-[14px] text-muted-foreground">How many</p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="How many cells">
        {choices.map((n) => (
          <button key={n} type="button" aria-pressed={amount === n} onClick={() => (setAmount(n), setNext(null))} className="lp-pill tabular">
            {n === total ? `All ${fmtInt(n)}` : fmtInt(n)}
          </button>
        ))}
      </div>

      {form === "files" && (
        <div className="mt-5">
          <label htmlFor="genes" className="block text-[14px] text-muted-foreground">
            Only these genes (optional)
          </label>
          <input
            id="genes"
            type="text"
            value={genesText}
            onChange={(e) => (setGenesText(e.target.value), setLook(null))}
            placeholder="CD8A, GZMB, FOXP3"
            autoComplete="off"
            spellCheck={false}
            className="mt-2 h-11 w-full rounded-[8px] bg-background px-3.5 font-mono text-[14px] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={download} disabled={busy} className="lp-btn-primary flex-1">
              {busy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
              {next ? "Download the next file" : "Download"}
            </button>
            {genes.length > 0 && (
              <button type="button" onClick={quickLook} disabled={looking} className="lp-btn-quiet">
                {looking && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                Compare first
              </button>
            )}
          </div>
          <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground" aria-live="polite">
            {note ?? `A zip of standard matrix files (matrix, genes, barcodes, and a table describing every cell). Scanpy and Seurat open it as it is.${amount > FILE_CELLS ? ` One file holds up to ${fmtInt(FILE_CELLS)} cells; the rest follow file by file.` : ""}`}
          </p>
          {look && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-[13px] tabular">
                <caption className="mb-2 text-left text-muted-foreground">Share of cells expressing each gene, in the first {fmtInt(look.cells)} cells</caption>
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th scope="col" className="py-1.5 pr-3 font-normal">
                      Cell type
                    </th>
                    {look.genes.map((g) => (
                      <th key={g.id} scope="col" className="px-2 py-1.5 text-right font-mono font-normal">
                        {g.symbol}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {look.groups.slice(0, 6).map((g) => (
                    <tr key={g.cell_type} className="border-t lp-hair">
                      <th scope="row" className="max-w-[150px] truncate py-1.5 pr-3 text-left font-normal" title={g.cell_type}>
                        {tidy(g.cell_type)}
                      </th>
                      {look.genes.map((gene) => {
                        const v = g.genes.find((x) => x.symbol === gene.symbol);
                        return (
                          <td key={gene.id} className="px-2 py-1.5 text-right">
                            {v ? `${Math.round(v.frac_expressing * 100)}%` : "–"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {form === "python" && (
        <div className="mt-5">
          <p className="text-[14.5px] leading-relaxed text-muted-foreground">
            {amount > FILE_CELLS
              ? "These cells as AnnData, streamed by the singlet package, which is the fast way to take many. Each cell comes with its sample and study; the file download adds the full table of labels."
              : "These cells as AnnData, with a table describing every cell. From there, write any format you need."}
          </p>
          <CodeToCopy code={pythonFor([{ name: "cells", where }], amount)} label="the Python code" />
        </div>
      )}

      {form === "r" && (
        <div className="mt-5">
          <p className="text-[14.5px] leading-relaxed text-muted-foreground">These cells as a SingleCellExperiment, or a Seurat object if you ask for one.</p>
          <CodeToCopy code={rFor([{ name: "cells", where }], amount)} label="the R code" />
        </div>
      )}

      {form === "assistant" && <AssistantWay prompt={promptFor([{ name: "cells", described }], amount)} />}
    </aside>
  );
}

export default GetCells;
