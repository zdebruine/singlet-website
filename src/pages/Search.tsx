import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, Copy, Download, Loader2, Plus, X } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { SearchBox } from "@/components/SearchBox";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePageMeta } from "@/hooks/usePageMeta";
import { apiClient } from "@/integrations/api/client";
import { askCells, clausesOf, exportUrl, fieldName, geneSummary, isUnknown, labelOf, tidy, whereOf, type CellAnswer, type Clause, type FacetValue, type GeneSummary } from "@/integrations/api/cells";
import type { StudyRow } from "@/integrations/api/types";
import { fmtBytes, fmtCompact, fmtInt } from "@/lib/catalog-display";
import { MCP_URL } from "@/lib/mcp-snippets";
import { searchDestination } from "@/lib/search-routing";
import { CONTRASTS, LEAD_SEARCH, MORE_SEARCHES } from "@/lib/snapshot";
import { cn } from "@/lib/utils";
import { costOfCells, standing, type Tier } from "../../functions/_shared/billing-model";
import { PRICING_SHOWN } from "@/components/landing/sections";

// The search page: ask for cells in words, see what the question was read as, narrow it by what the answer holds,
// and take the cells. One input for the question; everything else is the answer.

/** The fields offered for narrowing, most useful first. A field appears only when the answer splits on it. */
const NARROW_ORDER = ["cell_type", "tissue", "disease", "donor_status", "perturbation", "sex", "development_stage", "ancestry", "assay", "sample_kind", "sorted_cell_type", "organism"];
const SHOWN_AT_FIRST = 4;
const AMOUNTS = [1000, 5000, 10000];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** This month's downloads from this browser, as serving cost: what the allowance line is drawn from until the server keeps the ledger. */
const USAGE_KEY = "singlet.usage.v1";
const month = () => new Date().toISOString().slice(0, 7);
function readUsage(): number {
  try {
    const u = JSON.parse(window.localStorage.getItem(USAGE_KEY) ?? "null") as { month: string; cost: number } | null;
    return u && u.month === month() ? u.cost : 0;
  } catch {
    return 0;
  }
}
function addUsage(cost: number): number {
  const total = readUsage() + cost;
  try {
    window.localStorage.setItem(USAGE_KEY, JSON.stringify({ month: month(), cost: total }));
  } catch {
    /* private mode: the count lasts for this page only */
  }
  return total;
}

/** What the filter says, in words, for the search box when the filter has been edited by hand. */
function phrase(answer: CellAnswer, clauses: Clause[]): string {
  return clauses.map((c) => `${c.not ? "not " : ""}${c.any.map((v) => labelOf(answer, c.field, v)).join(" or ")}`).join(", ");
}

/** The ways this answer can be narrowed: fields on which its cells split into at least two named groups. */
function narrowings(answer: CellAnswer, clauses: Clause[]): { field: string; values: FacetValue[] }[] {
  const pinned = new Set(clauses.filter((c) => !c.not && c.any.length === 1).map((c) => c.field));
  const out: { field: string; values: FacetValue[] }[] = [];
  for (const field of NARROW_ORDER) {
    // A cell-type filter still splits into the subtypes it covers.
    const source = field === "cell_type" ? (answer.filters.find((f) => f.field === "cell_type")?.contributing ?? answer.facets.cell_type) : answer.facets[field];
    if (field !== "cell_type" && pinned.has(field)) continue;
    const values = (source ?? []).filter((v) => v.cells > 0 && !isUnknown(v)).slice(0, 6);
    if (values.length >= 2) out.push({ field, values });
  }
  return out;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
      className="inline-flex items-center gap-1.5 min-h-6 text-[13px] text-muted-foreground hover:text-foreground"
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** "Get these cells": how many, which genes, in what form, and where the visitor stands with the free allowance. */
function GetCells({ answer }: { answer: CellAnswer }) {
  const { user, openSignIn } = useAuth();
  const where = answer.query.where;
  const total = answer.totals.cells;
  const [form, setForm] = useState<"files" | "python" | "claude">("files");
  const [amount, setAmount] = useState(Math.min(5000, total));
  const [genesText, setGenesText] = useState("");
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [used, setUsed] = useState(0);
  const [look, setLook] = useState<GeneSummary | null>(null);
  const [looking, setLooking] = useState(false);
  useEffect(() => setUsed(readUsage()), []);
  // A new answer starts a new download.
  useEffect(() => {
    setNext(null);
    setNote(null);
    setLook(null);
    setAmount(Math.min(5000, total));
  }, [where, total]);

  const genes = genesText.split(/[\s,;]+/).map((g) => g.trim()).filter(Boolean).slice(0, 200);
  const tier: Tier = user ? "account" : "visitor";
  const stand = standing(tier, used);
  const blocked = PRICING_SHOWN && stand.next !== null;

  const download = async () => {
    setBusy(true);
    setNote(null);
    const t0 = performance.now();
    try {
      let res: Response | null = null;
      // A file is capped by what one request may read; when the cells are spread thin, ask for fewer.
      for (let n = amount; n >= 250; n = Math.floor(n / 2)) {
        res = await fetch(next ?? exportUrl(where, { maxCells: n, genes }));
        if (res.status !== 413) break;
      }
      if (!res || !res.ok) {
        const j = (await res?.json().catch(() => null)) as { message?: string } | null;
        throw new Error(j?.message ?? "The download did not start. Try fewer cells or a few genes.");
      }
      const blob = await res.blob();
      const cells = Number(res.headers.get("X-Export-Cells") ?? 0);
      const name = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "singlet-cells.zip";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
      setNext(res.headers.get("X-Export-Next"));
      setUsed(addUsage(costOfCells(cells)));
      setNote(`${fmtInt(cells)} cells, ${fmtBytes(blob.size)}, in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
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
    <aside aria-label="Get these cells" className="rounded-[14px] bg-[var(--band)] p-6 lg:sticky lg:top-20">
      <h2 className="lp-h3">Get these cells</h2>
      <div role="group" aria-label="How to take them" className="mt-4 flex gap-1.5">
        {(["files", "python", "claude"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={form === f} onClick={() => setForm(f)} className="lp-pill">
            {f === "files" ? "Files" : f === "python" ? "Python" : "Claude"}
          </button>
        ))}
      </div>

      {form === "files" && (
        <div className="mt-5">
          <p className="text-[14px] text-muted-foreground">How many</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {AMOUNTS.filter((n) => n < total).concat(total <= 10000 ? [total] : []).map((n) => (
              <button key={n} type="button" aria-pressed={amount === n} onClick={() => (setAmount(n), setNext(null))} className="lp-pill tabular">
                {n === total ? `All ${fmtInt(n)}` : fmtInt(n)}
              </button>
            ))}
          </div>
          <label htmlFor="genes" className="mt-5 block text-[14px] text-muted-foreground">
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
            className="mt-2 w-full h-11 rounded-[8px] bg-background px-3.5 font-mono text-[14px] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
          {blocked ? (
            <div className="mt-5">
              <p className="text-[15px]">{stand.next === "sign_in" ? "You have used this month's downloads without an account." : "You have used this month's free downloads."}</p>
              {stand.next === "sign_in" ? (
                <button type="button" onClick={() => openSignIn({ reason: "Sign in to keep downloading. It is free." })} className="lp-btn-primary mt-3 w-full">
                  Sign in to keep going
                </button>
              ) : (
                <Link to="/#pricing" className="lp-btn-primary mt-3 w-full">
                  See the plan
                </Link>
              )}
            </div>
          ) : (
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
          )}
          <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground" aria-live="polite">
            {note ?? "A zip of standard matrix files (matrix, genes, barcodes, and a table describing every cell). Scanpy and Seurat open it as it is."}
          </p>
          {look && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-[13px] tabular">
                <caption className="mb-2 text-left text-muted-foreground">Share of cells expressing each gene, in the first {fmtInt(look.cells)} cells</caption>
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th scope="col" className="py-1.5 pr-3 font-normal">Cell type</th>
                    {look.genes.map((g) => (
                      <th key={g.id} scope="col" className="py-1.5 px-2 text-right font-mono font-normal">{g.symbol}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {look.groups.slice(0, 6).map((g) => (
                    <tr key={g.cell_type} className="border-t lp-hair">
                      <th scope="row" className="max-w-[150px] truncate py-1.5 pr-3 text-left font-normal" title={g.cell_type}>{tidy(g.cell_type)}</th>
                      {look.genes.map((gene) => {
                        const v = g.genes.find((x) => x.symbol === gene.symbol);
                        return <td key={gene.id} className="py-1.5 px-2 text-right">{v ? `${Math.round(v.frac_expressing * 100)}%` : "–"}</td>;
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
          <p className="text-[14.5px] leading-relaxed text-muted-foreground">Every matching cell, loaded into AnnData. This is the fastest way to take a lot of them.</p>
          <pre className="lp-codeblock mt-3 max-h-[320px] text-[12.5px]" tabIndex={0}>{`pip install singlet\n\n${answer.slice?.python ?? ""}`}</pre>
          <div className="mt-2 flex justify-end">
            <CopyButton text={answer.slice?.python ?? ""} label="the Python code" />
          </div>
        </div>
      )}

      {form === "claude" && (
        <div className="mt-5">
          <p className="text-[14.5px] leading-relaxed text-muted-foreground">Add the connector to Claude once, then ask for these cells in a conversation. Claude can compare genes across them or hand you the files.</p>
          <pre className="lp-codeblock mt-3 whitespace-pre-wrap break-all" tabIndex={0}>{MCP_URL}</pre>
          <div className="mt-2 flex items-center justify-between">
            <Link to="/docs/mcp" className="lp-link text-[14px]">
              How to add it <ArrowRight size={15} aria-hidden="true" />
            </Link>
            <CopyButton text={MCP_URL} label="the connector address" />
          </div>
        </div>
      )}

      {PRICING_SHOWN && (
        <p className="mt-5 border-t lp-hair pt-4 text-[13px] leading-relaxed text-muted-foreground tabular">
          {user ? "Free with your account" : "Free without an account"}: about {fmtCompact(stand.remaining_cells)} more cells this month.{" "}
          {!user && (
            <button type="button" onClick={() => openSignIn()} className="inline-flex min-h-6 items-center underline underline-offset-2 hover:text-foreground">
              Sign in for ten times more
            </button>
          )}
        </p>
      )}
    </aside>
  );
}

/** Where the cells come from: the studies holding most of them. */
function Sources({ answer }: { answer: CellAnswer }) {
  const ids = answer.studies.slice(0, 8).map((s) => s.gse_id);
  const { data } = useQuery({
    queryKey: ["study-titles", ids.join(" ")],
    queryFn: ({ signal }) => apiClient.search<StudyRow>({ q: ids.join(" "), level: "gse", limit: 20 }, signal),
    enabled: ids.length > 0,
    staleTime: 600_000,
  });
  const title = (id: string) => data?.data.find((r) => r.gse_id === id)?.title;
  if (!ids.length) return null;
  return (
    <section aria-labelledby="sources" className="mt-12">
      <h2 id="sources" className="lp-h3">
        Where they come from
      </h2>
      <ol className="mt-3">
        {answer.studies.slice(0, 8).map((s, i) => (
          <li key={s.gse_id} className={cn("lp-hair", i > 0 && "border-t")}>
            <Link to={`/study/${s.gse_id}`} className="group grid grid-cols-[1fr_auto] items-baseline gap-x-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-[15.5px] font-medium group-hover:underline underline-offset-4">{title(s.gse_id) ?? s.gse_id}</span>
                <span className="block font-mono text-[12.5px] text-muted-foreground">{s.gse_id}</span>
              </span>
              <span className="text-[14px] text-muted-foreground tabular">{fmtInt(s.cells)} cells</span>
            </Link>
          </li>
        ))}
      </ol>
      {answer.totals.studies > 8 && <p className="mt-3 text-[14px] text-muted-foreground tabular">and {fmtInt(answer.totals.studies - 8)} more studies.</p>}
    </section>
  );
}

/** Before a question is asked: what can be asked. */
function Start() {
  const asks = [LEAD_SEARCH.q, ...MORE_SEARCHES, ...CONTRASTS.flatMap((c) => [c.a.q, c.b.q])].slice(0, 9);
  return (
    <div className="mt-12 max-w-[720px]">
      <h2 className="lp-h3">Questions to start from</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {asks.map((q) => (
          <li key={q}>
            <Link to={searchDestination(q) ?? "/search"} className="lp-pill">
              {q}
            </Link>
          </li>
        ))}
      </ul>
      <p className="lp-text mt-8">Name a cell type, a tissue, a disease, a sex, an age or a treatment, in any order. Say “not” to leave something out. Looking for a study by its title or accession instead? <Link to="/browse" className="lp-link">Browse the studies</Link>.</p>
    </div>
  );
}

const Search = () => {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const q = sp.get("q")?.trim() || null;
  const whereParam = sp.get("where");
  const where = useMemo(() => {
    try {
      return whereParam ? (JSON.parse(whereParam) as unknown) : null;
    } catch {
      return null;
    }
  }, [whereParam]);
  const asked = !!(q || where);
  usePageMeta({ title: q ? `${q}: cells` : "Search cells", description: "Ask for single cells in plain English, narrow the answer, and download exactly those cells.", path: "/search", noindex: asked });

  const { data: answer, isPending, isFetching, error } = useQuery({
    queryKey: ["cells", q, whereParam],
    queryFn: ({ signal }) => askCells({ q, where }, signal),
    enabled: asked,
    staleTime: 300_000,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const clauses = useMemo(() => (answer ? clausesOf(answer.query.where) : null), [answer]);
  const [more, setMore] = useState(false);
  const [adding, setAdding] = useState("");
  const [addNote, setAddNote] = useState<string | null>(null);
  const [addBusy, setAddBusy] = useState(false);

  const go = (next: Clause[]) => navigate(next.length ? `/search?where=${encodeURIComponent(JSON.stringify(whereOf(next)))}` : "/search");
  const narrow = (field: string, value: string) => clauses && go([...clauses.filter((c) => !(c.field === field && !c.not)), { field, any: [value], not: false }]);
  const drop = (i: number) => clauses && go(clauses.filter((_, k) => k !== i));

  // A condition added in words is read on its own and AND-ed with what is already asked.
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!adding.trim() || !answer) return;
    setAddBusy(true);
    setAddNote(null);
    try {
      const r = await askCells({ q: adding, where: answer.query.where });
      const understood = (r.question?.readings.length ?? 0) > 0;
      if (!understood) {
        setAddNote(`“${adding}” is not something the atlas records. Try a cell type, tissue, disease, sex, age or treatment.`);
      } else {
        const merged = clausesOf(r.query.where);
        setAdding("");
        navigate(`/search?where=${encodeURIComponent(JSON.stringify(merged ? whereOf(merged) : r.query.where))}`);
      }
    } catch (err) {
      setAddNote(err instanceof Error ? err.message : "That could not be read.");
    } finally {
      setAddBusy(false);
    }
  };

  const boxText = q ?? (answer && clauses ? phrase(answer, clauses) : "");
  const ways = answer && clauses ? narrowings(answer, clauses) : [];
  const unread = answer?.question?.unparsed ?? [];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar search={false} />
      <main className="flex-1">
        <div className="container-site pt-8 pb-20 md:pt-12">
          <h1 className={cn(asked ? "sr-only" : "lp-h2")}>{asked ? "Search cells" : "What cells do you need?"}</h1>
          <div className={cn("max-w-[820px]", !asked && "mt-6")}>
            <SearchBox key={boxText} variant="hero" initialValue={boxText} placeholder={LEAD_SEARCH.q} autoFocus={!asked} />
          </div>

          {!asked && <Start />}

          {asked && error && !answer && (
            <p role="alert" className="mt-8 text-[16px]">
              {(error as Error).message}
            </p>
          )}
          {asked && isPending && !answer && <p className="mt-8 text-[16px] text-muted-foreground">Looking…</p>}

          {answer && (
            <div className={cn("mt-6 transition-opacity", isFetching && "opacity-60")}>
              {/* What the question was read as: each part can be taken away, and more can be added in words. */}
              <div className="flex flex-wrap items-center gap-2">
                {(clauses ?? []).map((c, i) => (
                  <span key={`${c.field}-${i}`} className="lp-pill !pr-1">
                    <span className="text-muted-foreground">{c.not ? `not ${fieldName(c.field)}` : fieldName(c.field)}</span>
                    <span className="font-medium">{c.any.map((v) => labelOf(answer, c.field, v)).join(" or ")}</span>
                    <button type="button" onClick={() => drop(i)} aria-label={`Remove ${fieldName(c.field)}`} className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground">
                      <X size={14} />
                    </button>
                  </span>
                ))}
                <form onSubmit={add} className="flex items-center">
                  <label htmlFor="add-condition" className="sr-only">
                    Add a condition in words
                  </label>
                  <span className="lp-pill !pl-2.5 !pr-1 focus-within:ring-2 focus-within:ring-[var(--ring)]">
                    {addBusy ? <Loader2 size={14} className="animate-spin text-muted-foreground" aria-hidden="true" /> : <Plus size={14} className="text-muted-foreground" aria-hidden="true" />}
                    <input id="add-condition" type="text" value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="and… only female, not cancer" autoComplete="off" className="h-8 w-[210px] bg-transparent text-[13.5px] placeholder:text-muted-foreground focus:outline-none" />
                  </span>
                </form>
              </div>
              {(addNote || unread.length > 0 || answer.question?.note) && (
                <p className="mt-3 text-[14px] text-muted-foreground" role="status">
                  {addNote ?? (unread.length > 0 ? `Not used: ${unread.join(", ")}. The atlas does not record that, so it was left out.` : answer.question?.note)}
                </p>
              )}

              <p className="mt-8 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular">
                <span className="font-semibold tracking-tight" style={{ fontSize: "clamp(34px, 4.4vw, 52px)", lineHeight: 1.05 }}>
                  {fmtInt(answer.totals.cells)}
                </span>
                <span className="text-[19px]">cells</span>
                <span className="text-[16px] text-muted-foreground">
                  in {fmtInt(answer.totals.samples)} samples from {fmtInt(answer.totals.studies)} {answer.totals.studies === 1 ? "study" : "studies"}
                  {answer.timing ? `, found in ${(answer.timing.total_ms / 1000).toFixed(2)} s` : ""}
                </span>
              </p>

              {answer.totals.cells === 0 ? (
                <div className="mt-8 max-w-[640px]">
                  <p className="lp-text">Nothing in the atlas matches all of that together. Take one part away above, or try one of these:</p>
                  <ul className="mt-3 space-y-1.5 text-[15.5px] tabular">
                    {(answer.relaxations ?? []).filter((r) => r.without > 0).map((r) => (
                      <li key={r.filter}>
                        Without <span className="font-medium">{r.filter.replace(/_/g, " ")}</span>: {fmtInt(r.without)} cells
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_380px]">
                  <div className="min-w-0">
                    {ways.length > 0 && (
                      <section aria-labelledby="narrow">
                        <h2 id="narrow" className="lp-h3">
                          Narrow it down
                        </h2>
                        <dl className="mt-2">
                          {(more ? ways : ways.slice(0, SHOWN_AT_FIRST)).map((w, i) => (
                            <div key={w.field} className={cn("grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[120px_1fr] lp-hair", i > 0 && "border-t")}>
                              <dt className="pt-1 text-[15px] text-muted-foreground">{cap(fieldName(w.field))}</dt>
                              <dd className="flex flex-wrap gap-2">
                                {w.values.map((v) => (
                                  <button key={v.value} type="button" onClick={() => narrow(w.field, v.value)} className="lp-pill" title={`${fmtInt(v.cells)} cells`}>
                                    <span className="max-w-[240px] truncate">{tidy(v.label ?? v.value)}</span>
                                    <span className="text-muted-foreground tabular">{Math.max(1, Math.round((v.cells / answer.totals.cells) * 100))}%</span>
                                  </button>
                                ))}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        {ways.length > SHOWN_AT_FIRST && (
                          <button type="button" onClick={() => setMore(!more)} className="lp-link mt-2 text-[14.5px]">
                            {more ? "Fewer ways" : `${ways.length - SHOWN_AT_FIRST} more ways to narrow`}
                          </button>
                        )}
                      </section>
                    )}
                    <Sources answer={answer} />
                    {(answer.caveats?.length ?? 0) > 0 && (
                      <details className="mt-12 max-w-[720px]">
                        <summary className="cursor-pointer text-[15px] text-muted-foreground hover:text-foreground">How far to trust the labels</summary>
                        <ul className="mt-3 list-disc space-y-2 pl-5 text-[14.5px] leading-relaxed text-muted-foreground">
                          {answer.caveats!.map((c) => (
                            <li key={c}>{c}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                  <GetCells answer={answer} />
                </div>
              )}
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Search;
