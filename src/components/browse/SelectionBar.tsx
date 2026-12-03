import { forwardRef, useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtBytes, fmtCompact, fmtInt } from "@/lib/catalog-display";
import { bundleUrl } from "@/integrations/api/client";
import { apiClient, isApiError } from "@/integrations/api/client";
import { useAuth } from "@/components/auth/AuthProvider";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Selection } from "./useSelection";

type Tab = "python" | "r" | "curl";

const TABS: { id: Tab; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "r", label: "R" },
  { id: "curl", label: "curl" },
];

/** Install lines are on /docs#install; a pip command never goes inside a Python block. */
const INSTALL_NOTE = "# Install: https://singlet.bio/docs#install";

export function snippetFor(tab: Tab, ids: string[], urls: Record<string, string> = {}): string {
  if (tab === "python") {
    if (ids.length === 1) return `${INSTALL_NOTE}\nimport singlet\nadata = singlet.load("${ids[0]}")`;
    return `${INSTALL_NOTE}\nimport singlet\nids = [${ids.map((i) => `"${i}"`).join(", ")}]\nadatas = {g: singlet.load(g) for g in ids}`;
  }
  // singlet::load, not bare load(): the package's load() masks base::load.
  if (tab === "r") {
    if (ids.length === 1) return `${INSTALL_NOTE}\nlibrary(singlet)\nsce <- singlet::load("${ids[0]}")`;
    return `${INSTALL_NOTE}\nlibrary(singlet)\nids <- c(${ids.map((i) => `"${i}"`).join(", ")})\nsces <- lapply(ids, singlet::load)`;
  }
  // A study whose single file is retired is fetched through its manifest (a JSON list of the per-sample objects); singlet.load() does that itself.
  const lines = ids.map((i) => `curl -O ${urls[i] ?? bundleUrl(i)}`);
  const manifests = ids.some((i) => (urls[i] ?? "").endsWith(".json"));
  return (manifests ? ["# a .json file is a study's file list; load the data with singlet.load(\"GSE…\") in Python or singlet::load() in R", ...lines] : lines).join("\n");
}

/** Trigger several downloads without a popup per file (hidden iframes). */
function downloadAll(ids: string[], urls: Record<string, string> = {}) {
  ids.forEach((id, i) => {
    setTimeout(() => {
      const f = document.createElement("iframe");
      f.style.display = "none";
      f.src = urls[id] ?? bundleUrl(id);
      document.body.appendChild(f);
      setTimeout(() => f.remove(), 60_000);
    }, i * 400);
  });
}

interface Props {
  selection: Selection;
  className?: string;
}

export const SelectionBar = forwardRef<HTMLDivElement, Props>(function SelectionBar({ selection, className }, ref) {
  const [tab, setTab] = useState<Tab>("python");
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [naming, setNaming] = useState(false);
  const [cohortName, setCohortName] = useState("");
  const { user, openSignIn } = useAuth();
  const { items, totals, clear, toggle } = selection;
  if (!items.length) return null;

  const ids = items.map((i) => i.gse_id);
  const urls = Object.fromEntries(items.map((i) => [i.gse_id, i.file_url ?? bundleUrl(i.gse_id)]));
  const code = snippetFor(tab, ids, urls);
  const downloadable = items.filter((i) => i.has_bundle).map((i) => i.gse_id);

  const copy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };
  const startSave = () => {
    if (!user) { openSignIn(); return; }
    setCohortName(`Cohort of ${ids.length} ${ids.length === 1 ? "study" : "studies"}`);
    setNaming(true);
  };
  const saveCohort = async () => {
    const name = cohortName.trim();
    if (!name) return;
    setNaming(false);
    setSaving(true); setSaveMessage("");
    try {
      const result = await apiClient.product.saveCohort({ name, notes: "Saved from Browse", visibility: "private", public_gse_ids: ids, catalog_version: "2026.09" });
      const cohort = result.cohort as { id?: string } | undefined;
      setSaveMessage("Saved");
      if (cohort?.id) window.location.assign(`/c/${cohort.id}`);
    } catch (e) { setSaveMessage(isApiError(e) ? e.message : "Could not save cohort."); }
    finally { setSaving(false); }
  };

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={cn("fixed inset-x-0 bottom-0 z-30 border-t border-dark-border surface-dark outline-none", className)}
      role="region"
      aria-label="Selected studies"
    >
      <div className="container-site py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-[13px] font-medium text-dark-foreground hover:text-white"
            aria-expanded={expanded}
          >
            {fmtInt(totals.studies)} {totals.studies === 1 ? "study" : "studies"} selected
            <span className="text-dark-muted font-normal">
              {" "}
              · {fmtCompact(totals.cells)} cells
              {totals.bytes > 0 && ` · ${fmtBytes(totals.bytes)}`}
            </span>
          </button>

          <div className="flex items-center rounded border border-dark-border overflow-hidden" role="tablist" aria-label="Snippet language">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "h-7 px-3 text-[12px] font-medium transition-colors",
                  tab === t.id ? "bg-white/10 text-white" : "text-dark-muted hover:text-dark-foreground"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={startSave} disabled={saving} className="btn-secondary btn-sm !bg-transparent !text-dark-foreground !border-dark-border hover:!bg-white/5">
              {saving ? "Saving…" : "Save cohort"}
            </button>
            <button type="button" onClick={copy} className="btn-secondary btn-sm !bg-transparent !text-dark-foreground !border-dark-border hover:!bg-white/5">
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => downloadAll(downloadable, urls)}
              disabled={!downloadable.length}
              className="btn-primary btn-sm"
              title={downloadable.length < ids.length ? `${ids.length - downloadable.length} selected studies have no file yet` : undefined}
            >
              <Download size={13} />
              Download {fmtInt(downloadable.length)} {downloadable.length === 1 ? "file" : "files"}
            </button>
            <button type="button" onClick={clear} className="btn-ghost !text-dark-muted hover:!text-white hover:!bg-white/5" aria-label="Clear selection">
              <X size={14} />
            </button>
          </div>
        </div>
        {saveMessage && <p className="mt-1 text-[12px] text-dark-muted">{saveMessage}</p>}

        <pre className="mt-2.5 font-mono text-[12.5px] leading-[1.55] text-dark-foreground whitespace-pre overflow-x-auto max-h-[112px]">{code}</pre>

        {expanded && (
          <ul className="mt-2 flex flex-wrap gap-1.5 max-h-[120px] overflow-y-auto">
            {items.map((i) => (
              <li key={i.gse_id}>
                <button
                  type="button"
                  onClick={() => toggle(i)}
                  className="inline-flex items-center gap-1 rounded border border-dark-border px-2 h-6 font-mono text-[11px] text-dark-foreground hover:bg-white/5"
                  title={i.title ?? i.gse_id}
                >
                  {i.gse_id}
                  <X size={10} className="text-dark-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent className="max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Save cohort</DialogTitle>
            <DialogDescription>
              {fmtInt(ids.length)} {ids.length === 1 ? "study" : "studies"}, pinned to catalogue 2026.09. Private until you share it.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); void saveCohort(); }} className="space-y-4">
            <label className="block">
              <span className="type-small text-muted-foreground">Name</span>
              <input
                className="input mt-1 w-full"
                value={cohortName}
                maxLength={100}
                autoFocus
                onChange={(e) => setCohortName(e.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setNaming(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={!cohortName.trim()}>Save cohort</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
});

export default SelectionBar;
