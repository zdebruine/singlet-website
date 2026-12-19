/**
 * DownloadPanel: how to take one study, in Python, in R or as files.
 *
 * A study is one `.singlet` file, or (once migrated) one object per sample plus a manifest. singlet.load reads either.
 */
import { useState } from "react";
import { ArrowRight, Check, Copy, Download } from "lucide-react";
import { Link } from "react-router-dom";
import { fmtBytes } from "@/lib/catalog-display";
import type { StudyS1 } from "@/integrations/api/types";

type Lang = "python" | "r" | "files";
const LANGS: { id: Lang; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "r", label: "R" },
  { id: "files", label: "Files" },
];
const LANG_KEY = "singlet:lang";

/** The visitor's snippet language, remembered in this browser. */
function useLanguage(): [Lang, (l: Lang) => void] {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const v = window.localStorage.getItem(LANG_KEY);
      return v === "r" || v === "files" ? v : "python";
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
  /** Public download URL; null when the study has no single file */
  bundleUrl: string | null | undefined;
  /** Size of what the study holds, in bytes */
  bundleBytes: number | null | undefined;
  /** Set when the study is stored as one object per sample plus a manifest. */
  s1?: StudyS1 | null;
  /** what the files were made with, for the last line */
  made?: string[];
  /** Which tabs to offer (all three by default); with one, no tab row is drawn. */
  ways?: Lang[];
  /** Drawn inside the study page's action row: no box and no heading. */
  bare?: boolean;
}

export function DownloadPanel({ accession, bundleUrl, bundleBytes, s1 = null, made = [], ways, bare = false }: DownloadPanelProps) {
  const downloadUrl = bundleUrl || null;
  // The old single file is gone once the study is retired from it: then the manifest is what there is to download.
  const manifestUrl = !downloadUrl && s1 ? s1.manifest_url : null;
  const ready = !!(downloadUrl || manifestUrl);
  const [chosen, setLang] = useLanguage();
  const langs = ways ? LANGS.filter((l) => ways.includes(l.id)) : LANGS;
  const lang = langs.some((l) => l.id === chosen) ? chosen : langs[0].id;
  const [copied, setCopied] = useState(false);
  // singlet::load, not bare load(): the package's load() masks base::load.
  const code =
    lang === "python"
      ? `import singlet\nadata = singlet.load("${accession}")`
      : lang === "r"
        ? `library(singlet)\nsce <- singlet::load("${accession}")`
        : `curl -LO "${downloadUrl ?? manifestUrl}"`;
  const copy = () =>
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  const files = manifestUrl ? `${s1!.n_samples} sample file${s1!.n_samples === 1 ? "" : "s"}` : "one file";
  const size = bundleBytes ?? s1?.bytes ?? null;
  const cells = `/search?${new URLSearchParams({ f: "1", studies: accession })}`;

  return (
    <section className={bare ? "getp" : "sc"} aria-labelledby={bare ? undefined : "get-h"} aria-label={bare ? "Get this study" : undefined}>
      {!bare && <h2 id="get-h">Get this study</h2>}
      {!ready ? (
        <p className="tiny" style={{ marginTop: 0 }}>
          <b>File pending.</b> The samples are processed and the study file is being assembled, so <code>singlet.load("{accession}")</code> will not work until it is done.
        </p>
      ) : (
        <>
          {langs.length > 1 && <div className="tabs2" role="tablist" aria-label="How to get it">
            {langs.map((l) => (
              <button key={l.id} type="button" role="tab" aria-selected={lang === l.id} onClick={() => setLang(l.id)}>
                {l.label}
              </button>
            ))}
          </div>}
          {lang === "files" && (
            <p className="tiny" style={{ margin: "0 0 10px" }}>
              {manifestUrl
                ? `The study is ${files}. The file list gives the address of each, and the Python and R packages read them.`
                : "The study is one file, read by the Python and R packages."}{" "}
              For 10x-style matrix files that open in any tool, choose the cells and press Download.
            </p>
          )}
          <pre className="codebox">{code}</pre>
          <div className="row2">
            {/* the study page's action row carries its own Choose cells link and the size line */}
            {!bare && (
              <Link to={cells} className="bt k">
                Choose cells <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
            {lang === "files" ? (
              <a href={(downloadUrl ?? manifestUrl)!} download className="bt">
                <Download size={14} aria-hidden="true" /> {downloadUrl ? "Download" : "File list"}
              </a>
            ) : (
              <button type="button" className="bt" onClick={copy}>
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
              </button>
            )}
          </div>
          {!bare && (
            <p className="tiny">
              {[size != null ? fmtBytes(size) : null, files, ...made].filter(Boolean).join(" · ")} ·{" "}
              <Link to="/data-license" className="u">CC0</Link>
            </p>
          )}
          <p className="tiny" style={{ marginTop: 4 }}>
            {lang === "r" ? "Gives a SingleCellExperiment or Seurat object." : lang === "python" ? "Gives an AnnData object." : ""}{" "}
            <Link to="/docs#install" className="u">Install the package</Link> · <Link to="/docs#singlet-file" className="u">What each sample holds</Link>
          </p>
        </>
      )}
    </section>
  );
}

export default DownloadPanel;
