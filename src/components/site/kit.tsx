/**
 * Small pieces shared by the home page and the site pages: a live number, a value or code block to copy,
 * and Get started (the assistant apps and the Python and R tabs, with their marks). Styles are in src/styles/landing.css (lp-*, site-*).
 */
import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/integrations/api/client";
import type { CorpusStats } from "@/integrations/api/types";
import { Mark, type MarkName } from "@/components/Marks";
import { MCP_URL, claudeCodeConfigNoKey, codexConfigNoKey } from "@/lib/mcp-snippets";
import { EXAMPLE_STUDY } from "@/lib/site-facts";
import { cn } from "@/lib/utils";

/**
 * The atlas counts, the one source every page quotes (/api/stats, read live from the shipped catalog and edge-cached for 2 minutes).
 * The home page is prerendered from a build-time snapshot that only fills the first paint; this query replaces it at once, then
 * again every 5 minutes and when the tab regains focus, so an open page never shows numbers older than that.
 */
export const CORPUS_STATS_REFRESH_MS = 300_000;
export function useCorpusStats(): CorpusStats | undefined {
  const { data } = useQuery({
    queryKey: ["corpus-stats"],
    queryFn: () => apiClient.stats(),
    staleTime: 60_000,
    refetchInterval: CORPUS_STATS_REFRESH_MS,
    refetchOnWindowFocus: true,
  });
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

// ── Assistant apps ─────────────────────────────────────────────────────────────────────────────────────────────────

export type AppId = "claude" | "claude-code" | "codex" | "chatgpt" | "cursor" | "copilot" | "gemini";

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

/** Cursor's configuration on one line, so the hero card stays short. */
const CURSOR = `{ "mcpServers": { "singlet": { "url": "${MCP_URL}" } } }`;

const GEMINI = `gemini mcp add --scope user --transport http singlet ${MCP_URL}`;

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
    id: "chatgpt",
    name: "ChatGPT",
    where: "Developer mode",
    mark: "openai",
    steps: ["Turn on Developer mode, open Settings, then Connectors, and choose Create.", "Choose OAuth and paste the address.", SIGN_IN],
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
    copy: { value: codexConfigNoKey, label: "the Codex commands", block: true, caption: "bash" },
  },
  {
    id: "cursor",
    name: "Cursor",
    where: "~/.cursor/mcp.json",
    mark: "cursor",
    steps: ["Add this to ~/.cursor/mcp.json.", "Turn the singlet server on in Cursor's settings.", SIGN_IN],
    copy: { value: CURSOR, label: "the Cursor configuration", block: true, caption: "json" },
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    where: "VS Code",
    mark: "copilot",
    steps: ["In VS Code, run MCP: Add Server from the Command Palette, choose HTTP and paste the address.", SIGN_IN],
    copy: { value: MCP_URL, label: "the connector address" },
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    where: "Terminal",
    mark: "gemini",
    steps: ["Run the command, then type /mcp auth singlet in Gemini CLI.", SIGN_IN],
    copy: { value: GEMINI, label: "the Gemini CLI command", block: true, caption: "bash" },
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

/** The short Python and R tabs of Get started: install, load a study, load the studies that match a description. */
export const PYTHON_START = `pip install singlet

import singlet
adata = singlet.load("${EXAMPLE_STUDY}")
ipf = singlet.find_load("idiopathic pulmonary fibrosis lung", limit=3)`;

export const R_START = `remotes::install_github("Singlet-Bio/singlet", subdir = "r")

sce <- singlet::load("${EXAMPLE_STUDY}")
ipf <- singlet::find_load("idiopathic pulmonary fibrosis lung", limit = 3)`;

type StartId = AppId | "python" | "r";
const START_TABS: { id: StartId; name: string; mark: MarkName }[] = [
  ...APPS.map((a) => ({ id: a.id as StartId, name: a.name, mark: a.mark })),
  { id: "python", name: "Python", mark: "python" },
  { id: "r", name: "R", mark: "r" },
];

/**
 * Get started, in one card: every assistant app and both languages as tabs, the chosen one's steps below. This is the
 * whole setup guide; /start redirects here. The body keeps one height across tabs so the hero does not jump.
 */
export function GetStarted({ className }: { className?: string }) {
  const [id, setId] = useState<StartId>("claude");
  const app = APPS.find((a) => a.id === id);
  return (
    <div className={className}>
      <div role="tablist" aria-label="Get started with" className="-mx-1 flex flex-wrap gap-1">
        {START_TABS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={id === s.id}
            onClick={() => setId(s.id)}
            className={cn("site-tab", s.id === "python" && "sm:ml-2")}
          >
            <Mark name={s.mark} size={15} />
            {s.name}
          </button>
        ))}
      </div>
      <div className="mt-4 min-h-[214px]" role="tabpanel">
        {app ? (
          <>
            <p className="mb-2 text-[13px] text-muted-foreground">{app.where}</p>
            <AppSetup app={app} />
          </>
        ) : (
          <>
            <p className="mb-2 text-[13px] text-muted-foreground">{id === "python" ? "AnnData, from PyPI" : "SingleCellExperiment or Seurat, from GitHub"}</p>
            <CodeBlock code={id === "python" ? PYTHON_START : R_START} label={`the ${id === "python" ? "Python" : "R"} example`} caption={id === "python" ? "Python" : "R"} wrap />
          </>
        )}
      </div>
    </div>
  );
}
