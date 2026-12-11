/**
 * Small pieces shared by the home, Start, Data and AI-ready pages: a live number, a value or code block to copy, the
 * Python and R tabs, and the assistant apps with their marks. Styles are in src/styles/landing.css (lp-*, site-*).
 */
import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/integrations/api/client";
import type { CorpusStats } from "@/integrations/api/types";
import { Mark, type MarkName } from "@/components/Marks";
import { MCP_URL, claudeCodeConfigNoKey, cursorConfigNoKey } from "@/lib/mcp-snippets";
import { EXAMPLE_STUDY } from "@/lib/site-facts";
import { cn } from "@/lib/utils";

/** The atlas counts, refreshed in the browser (the home page is prerendered from a snapshot). */
export function useCorpusStats(): CorpusStats | undefined {
  const { data } = useQuery({ queryKey: ["corpus-stats"], queryFn: () => apiClient.stats(), staleTime: 120_000 });
  return data;
}

export const LIVE_NOTE = "Live. New studies are reprocessed around the clock and these counts update every hour.";

/** A green dot that says a number is live, with the note on hover and for screen readers. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn("site-live", className)} title={LIVE_NOTE} role="img" aria-label={LIVE_NOTE}>
      <span className="site-live-ring" aria-hidden="true" />
      <span className="site-live-core" aria-hidden="true" />
    </span>
  );
}

/** A number with its live dot as a superscript. */
export function LiveNumber({ value, className }: { value: string; className?: string }) {
  return (
    <span className={cn("relative inline-flex items-start tabular", className)}>
      {value}
      <LiveDot className="ml-1 mt-[0.18em]" />
    </span>
  );
}

function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const copy = (text: string) =>
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  return [copied, copy];
}

/** A one-line value (an address, a command) on the dark code ground, with a copy button. */
export function CopyField({ value, label, className }: { value: string; label: string; className?: string }) {
  const [copied, copy] = useCopy();
  return (
    <div className={cn("site-code flex items-center gap-3 py-2 pl-4 pr-2", className)}>
      <code className="min-w-0 flex-1 truncate font-mono text-[13.5px]">{value}</code>
      <button type="button" onClick={() => copy(value)} aria-label={`Copy ${label}`} className="site-copy">
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** A code block on the dark ground, with a small caption (BASH, PYTHON, R) and a copy button. */
export function CodeBlock({ code, label, caption, className, wrap }: { code: string; label: string; caption?: string; className?: string; wrap?: boolean }) {
  const [copied, copy] = useCopy();
  return (
    <div className={cn("site-code relative", className)}>
      <div className="flex h-11 items-center justify-between pl-4 pr-2">
        <span className="font-mono text-[11.5px] uppercase tracking-[0.08em] opacity-60">{caption}</span>
        <button type="button" onClick={() => copy(code)} aria-label={`Copy ${label}`} className="site-copy">
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className={cn("overflow-x-auto px-4 pb-4 font-mono text-[13px] leading-[1.75]", wrap && "whitespace-pre-wrap break-all")} tabIndex={0} aria-label={label}>
        {code}
      </pre>
    </div>
  );
}

// ── Python and R ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The same three things in each language: load a study, find studies by description, load what you found and save it. */
export const PYTHON_EXAMPLE = `pip install singlet

import singlet

# one study, as AnnData
adata = singlet.load("${EXAMPLE_STUDY}")

# studies that match a description
ids = singlet.find("idiopathic pulmonary fibrosis lung")

# load the top matches together, then save
ipf = singlet.find_load("idiopathic pulmonary fibrosis lung", limit=3)
ipf.write_h5ad("ipf.h5ad")`;

export const R_EXAMPLE = `remotes::install_github("Singlet-Bio/singlet", subdir = "r")

# one study, as SingleCellExperiment
sce <- singlet::load("${EXAMPLE_STUDY}")

# studies that match a description
ids <- singlet::find("idiopathic pulmonary fibrosis lung")

# load the top matches together, as Seurat, then save
ipf <- singlet::find_load("idiopathic pulmonary fibrosis lung", as = "seurat", limit = 3)
saveRDS(ipf, "ipf.rds")`;

const LANGS: { id: "python" | "r"; name: string; code: string }[] = [
  { id: "python", name: "Python", code: PYTHON_EXAMPLE },
  { id: "r", name: "R", code: R_EXAMPLE },
];

/** Python first; R one click away. */
export function CodeTabs({ className }: { className?: string }) {
  const [lang, setLang] = useState<"python" | "r">("python");
  const current = LANGS.find((l) => l.id === lang)!;
  return (
    <div className={className}>
      <div role="tablist" aria-label="Language" className="flex gap-2">
        {LANGS.map((l) => (
          <button key={l.id} type="button" role="tab" aria-selected={lang === l.id} onClick={() => setLang(l.id)} className="site-tab">
            <Mark name={l.id} size={17} />
            {l.name}
          </button>
        ))}
      </div>
      <CodeBlock code={current.code} label={`the ${current.name} example`} caption={current.name} className="mt-3" />
    </div>
  );
}

// ── Assistant apps ─────────────────────────────────────────────────────────────────────────────────────────────────

export type AppId = "claude" | "claude-code" | "codex" | "chatgpt" | "cursor";

export interface App {
  id: AppId;
  name: string;
  where: string;
  mark: MarkName;
  /** What to do, step by step; the last step is always the sign-in. */
  steps: ReactNode[];
  /** The one value to paste or run. */
  copy: { value: string; label: string; block?: boolean; caption?: string };
}

export const SIGN_IN = "Sign in with Google or GitHub when the browser opens. The first sign-in creates your free account.";

const CODEX = `codex mcp add singlet --url ${MCP_URL}
codex mcp login singlet`;

export const APPS: App[] = [
  {
    id: "claude",
    name: "Claude",
    where: "Web, desktop and mobile, including Claude for Science",
    mark: "claude",
    steps: ["Open Settings, then Connectors, and choose Add custom connector.", "Paste the address and press Add.", SIGN_IN],
    copy: { value: MCP_URL, label: "the connector address" },
  },
  {
    id: "claude-code",
    name: "Claude Code",
    where: "Terminal",
    mark: "claude",
    steps: ["Run the command.", "In Claude Code, type /mcp, choose singlet and Authenticate.", SIGN_IN],
    copy: { value: claudeCodeConfigNoKey, label: "the Claude Code command", block: true, caption: "bash" },
  },
  {
    id: "codex",
    name: "Codex",
    where: "CLI and IDE extension",
    mark: "openai",
    steps: ["Run the two commands.", SIGN_IN],
    copy: { value: CODEX, label: "the Codex commands", block: true, caption: "bash" },
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    where: "Developer mode",
    mark: "openai",
    steps: ["Turn on Developer mode, open Settings, then Connectors, and choose Create.", "Choose OAuth and paste the address.", SIGN_IN],
    copy: { value: MCP_URL, label: "the connector address" },
  },
  {
    id: "cursor",
    name: "Cursor",
    where: "~/.cursor/mcp.json",
    mark: "cursor",
    steps: ["Add this to ~/.cursor/mcp.json.", "Turn the singlet server on in Cursor's settings.", SIGN_IN],
    copy: { value: cursorConfigNoKey, label: "the Cursor configuration", block: true, caption: "json" },
  },
];

/** The steps and the value to copy for one app. */
export function AppSetup({ app }: { app: App }) {
  return (
    <div>
      <ol className="space-y-2.5">
        {app.steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[24px_1fr] gap-x-2.5 text-[15px] leading-relaxed">
            <span className="site-step-dot" aria-hidden="true">
              {i + 1}
            </span>
            <span>{s}</span>
          </li>
        ))}
      </ol>
      {app.copy.block ? (
        <CodeBlock code={app.copy.value} label={app.copy.label} caption={app.copy.caption} className="mt-4" wrap />
      ) : (
        <CopyField value={app.copy.value} label={app.copy.label} className="mt-4" />
      )}
    </div>
  );
}

/** Tabs of apps, each with its mark; the chosen app's setup below. */
export function AppTabs({ className }: { className?: string }) {
  const [id, setId] = useState<AppId>("claude");
  const app = APPS.find((a) => a.id === id)!;
  return (
    <div className={className}>
      <div role="tablist" aria-label="Your AI app" className="-mx-1 flex flex-wrap gap-1">
        {APPS.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={id === a.id} onClick={() => setId(a.id)} className="site-tab">
            <Mark name={a.mark} size={15} />
            {a.name}
          </button>
        ))}
      </div>
      <p className="mt-4 text-[13px] text-muted-foreground">{app.where}</p>
      <div className="mt-2">
        <AppSetup app={app} />
      </div>
    </div>
  );
}

/** A row of the app marks with their names, as a quiet "works with" line. */
export function WorksWith({ className }: { className?: string }) {
  const shown: [MarkName, string][] = [
    ["claude", "Claude"],
    ["claude", "Claude Code"],
    ["openai", "Codex"],
    ["openai", "ChatGPT"],
    ["cursor", "Cursor"],
    ["python", "Python"],
    ["r", "R"],
  ];
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px] text-muted-foreground", className)} aria-label="Works with">
      {shown.map(([m, n]) => (
        <li key={n} className="inline-flex items-center gap-1.5">
          <Mark name={m} size={15} />
          {n}
        </li>
      ))}
    </ul>
  );
}
