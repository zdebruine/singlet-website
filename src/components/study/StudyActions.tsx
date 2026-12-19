/**
 * The study page's action row, in the search page's quiet style: plain underlined words that each open their panel beneath the row
 * (the file, the questions for an assistant, the loaders), and a link that takes the study's cells to the search page.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { DownloadPanel } from "@/components/DownloadPanel";
import { AssistantCard } from "./AssistantCard";
import { fmtBytes } from "@/lib/catalog-display";
import type { StudyS1 } from "@/integrations/api/types";
import type { StudyAsk } from "@/lib/study-prompts";

type Open = "files" | "ai" | "code";

interface Props {
  gse: string;
  bundleUrl: string | null | undefined;
  bundleBytes: number | null | undefined;
  s1: StudyS1 | null | undefined;
  made: string[];
  asks: StudyAsk[];
  /** whether any sample made it into a file */
  any: boolean;
}

export function StudyActions({ gse, bundleUrl, bundleBytes, s1, made, asks, any }: Props) {
  // the loaders are the page's first answer: open on arrival
  const [open, setOpen] = useState<Open | null>("code");
  const size = bundleBytes ?? s1?.bytes ?? null;
  const files = !bundleUrl && s1 ? `${s1.n_samples} sample file${s1.n_samples === 1 ? "" : "s"}` : bundleUrl ? "one file" : null;
  const ways: { key: Open; label: string; show: boolean }[] = [
    { key: "files", label: "Download", show: true },
    { key: "ai", label: "Analyze with AI", show: asks.length > 0 },
    { key: "code", label: "Load in Python or R", show: true },
  ];
  if (!any)
    return (
      <div className="acts">
        <p className="actnote">No samples in this study completed processing, so it has no published files.</p>
      </div>
    );
  return (
    <div className="acts">
      <div className="actrow">
        <div className="actw" role="group" aria-label="Get this study">
          {ways
            .filter((w) => w.show)
            .map((w) => (
              <button key={w.key} type="button" className="act" aria-expanded={open === w.key} aria-controls="actp" onClick={() => setOpen(open === w.key ? null : w.key)}>
                {w.label}
              </button>
            ))}
          <Link to={`/search?${new URLSearchParams({ f: "1", studies: gse })}`} className="act">
            Choose cells
          </Link>
        </div>
        <p className="actmeta">
          {[size != null ? fmtBytes(size) : null, files, ...made].filter(Boolean).join(" · ")}
          {(size != null || files || made.length > 0) && " · "}
          <Link to="/data-license" className="u">CC0</Link>
        </p>
      </div>
      {open && (
        <div id="actp" className="actp">
          {open === "ai" ? (
            <AssistantCard asks={asks} bare />
          ) : (
            <DownloadPanel accession={gse} bundleUrl={bundleUrl} bundleBytes={bundleBytes} s1={s1} made={made} ways={open === "files" ? ["files"] : ["python", "r"]} bare />
          )}
          <button type="button" className="actx" onClick={() => setOpen(null)} aria-label="Close">
            Close
          </button>
        </div>
      )}
    </div>
  );
}
