/**
 * DownloadPanel — download UX for a study.
 *
 * A study is one `.singlet` file, or (once migrated) one object per sample plus a manifest. Shows the license note, a
 * Download button (public data URL) and copy-able Python / R / curl one-liners. singlet.load reads either layout.
 */
import { useState } from "react";
import { Download } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { CodeBlock } from "@/components/CodeBlock";
import type { StudyS1 } from "@/integrations/api/types";

type Lang = "python" | "r" | "curl";
const LANGS: { id: Lang; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "r", label: "R" },
  { id: "curl", label: "curl" },
];
const LANG_KEY = "singlet:lang";

/** The visitor's snippet language, remembered in this browser. */
function useLanguage(): [Lang, (l: Lang) => void] {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const v = window.localStorage.getItem(LANG_KEY);
      return v === "r" || v === "curl" ? v : "python";
    } catch {
      return "python";
    }
  });
  const setLang = (l: Lang) => {
    setLangState(l);
    try {
      window.localStorage.setItem(LANG_KEY, l);
    } catch {
      /* storage blocked */
    }
  };
  return [lang, setLang];
}

interface DownloadPanelProps {
  /** GSE accession */
  accession: string;
  /** Public download URL — null means no bundle has been published yet */
  bundleUrl: string | null | undefined;
  /** Bundle size in bytes */
  bundleBytes: number | null | undefined;
  /** Set when the study is stored as one object per sample plus a manifest. */
  s1?: StudyS1 | null;
  /** Single-column layout for a narrow sidebar. */
  stacked?: boolean;
  className?: string;
}

export function DownloadPanel({ accession, bundleUrl, bundleBytes, s1 = null, stacked = false, className }: DownloadPanelProps) {
  const downloadUrl = bundleUrl || null;
  // The old single file is gone once the study is retired from it: then the manifest is what there is to download.
  const manifestUrl = !downloadUrl && s1 ? s1.manifest_url : null;
  const [lang, setLang] = useLanguage();
  // In the narrow sidebar the trailing comments don't fit; drop them there.
  // Install lines live on /docs#install — a pip command never goes in a Python block.
  const py = stacked
    ? `import singlet\nadata = singlet.load("${accession}")`
    : `import singlet\nadata = singlet.load("${accession}")   # AnnData`;
  // singlet::load, not bare load(): the package's load() masks base::load.
  const r = stacked
    ? `library(singlet)\nsce <- singlet::load("${accession}")`
    : `library(singlet)\nsce <- singlet::load("${accession}")   # SingleCellExperiment`;
  const curl = downloadUrl
    ? `curl -L "${downloadUrl}" -o "${accession}.singlet"`
    : manifestUrl
      ? `curl -L "${manifestUrl}" -o "${accession}.manifest.json"   # the study's file list; singlet.load() reads the data`
      : `# No bundle published yet for ${accession}`;

  return (
    <div className={cn("surface overflow-hidden", className)}>
      <div className={cn("px-4 py-3 border-b border-border flex gap-3", stacked ? "flex-col" : "items-center justify-between flex-wrap")}>
        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[13px] text-muted-foreground min-w-0">
          <span className="font-mono text-foreground truncate">{manifestUrl ? `${accession} · ${s1!.n_samples} sample file${s1!.n_samples === 1 ? "" : "s"}` : `${accession} · study file`}</span>
          <span aria-hidden="true">·</span>
          <Link to="/data-license" className="hover:text-foreground">CC0</Link>
          {!stacked && (
            <>
              <span aria-hidden="true">·</span>
              <span>no account required</span>
            </>
          )}
        </div>
        {downloadUrl ? (
          <a href={downloadUrl} download className={cn("btn-primary", stacked ? "w-full" : "btn-sm")}>
            <Download size={14} /> Download
          </a>
        ) : manifestUrl ? (
          <a href={manifestUrl} download className={cn("btn-primary", stacked ? "w-full" : "btn-sm")}>
            <Download size={14} /> File list
          </a>
        ) : (
          <span className="flag self-start">File pending</span>
        )}
      </div>
        {/* min-w-0 lets each block shrink to its column so long lines scroll inside
            the block instead of being clipped; the narrow sidebar soft-wraps instead. */}
        <div className="p-3 space-y-2 [&>*]:min-w-0">
          <div className="inline-flex rounded border border-border overflow-hidden" role="group" aria-label="Language">
            {LANGS.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={lang === l.id}
                onClick={() => setLang(l.id)}
                className={cn(
                  "h-7 px-3 text-[12px] font-medium border-r border-border last:border-r-0 transition-colors",
                  lang === l.id ? "bg-secondary text-foreground" : "bg-card text-muted-foreground hover:text-foreground"
                )}
              >
                {l.label}
              </button>
            ))}
          </div>
          <CodeBlock code={lang === "python" ? py : lang === "r" ? r : curl} label={lang} compact wrap={stacked} />
        </div>
      {manifestUrl ? (
        <p className="px-4 pb-3 text-xs text-muted-foreground leading-relaxed">
          <code className="code-inline">singlet.load("{accession}")</code> gives AnnData in Python and{" "}
          <code className="code-inline">singlet::load("{accession}")</code> a SingleCellExperiment or Seurat object in R, fetching only
          what they need. For matrix files without either package, see{" "}
          <Link to="/docs#partial-download" className="text-primary hover:underline">Download just part of a study</Link>.{" "}
          <Link to="/docs#install" className="text-primary hover:underline">Install</Link> ·{" "}
          <Link to="/docs#singlet-file" className="text-primary hover:underline">What's inside →</Link>
        </p>
      ) : downloadUrl ? (
        <p className="px-4 pb-3 text-xs text-muted-foreground leading-relaxed">
          One file per study; filter by <code className="code-inline">gsm_id</code> after loading.{" "}
          <Link to="/docs#install" className="text-primary hover:underline">Install</Link> ·{" "}
          <Link to="/docs#singlet-file" className="text-primary hover:underline">What's inside →</Link>
        </p>
      ) : (
        <p className="px-4 pb-3 text-xs text-muted-foreground leading-relaxed">
          The samples are processed but the study file is still being assembled, so <code className="code-inline">singlet.load("{accession}")</code> will
          not work until it is. The study will appear in default searches once the file is published.
        </p>
      )}
    </div>
  );
}

export default DownloadPanel;
