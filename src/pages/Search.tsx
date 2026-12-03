import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Composer } from "@/components/Composer";
import { Comparison } from "@/components/search/Comparison";
import { GetCells } from "@/components/search/GetCells";
import { usePageMeta } from "@/hooks/usePageMeta";
import { apiClient } from "@/integrations/api/client";
import { askCells, clauseText, clausesOf, fieldName, isUnknown, labelOf, sameWhere, tidy, whereOf, type CellAnswer, type Clause, type FacetValue } from "@/integrations/api/cells";
import type { StudyRow } from "@/integrations/api/types";
import { fmtInt } from "@/lib/catalog-display";
import { exclusiveGroups, namedSeveral, nameFor, splitBy, withClause, type GroupDraft } from "@/lib/contrast";
import { MAX_GROUPS, useGroups, type Group } from "@/lib/groups";
import { describeCells, notRecorded, replyTo, whyEmpty } from "@/lib/reply";
import { searchDestination } from "@/lib/search-routing";
import { CONTRASTS, HERO_ASKS, LEAD_SEARCH } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

// The search page is a conversation about cells. The visitor describes what they need; the page says what it read,
// what came back and whether that is what was asked for, and offers ways to narrow it. A set can be kept as a named
// group; two or more groups are a comparison, checked for what else differs between them, and taken in one download.
// docs/LANDING.md has the reasoning.

/** The fields offered for narrowing, most useful first. A field appears only when the answer splits on it. */
const NARROW_ORDER = ["cell_type", "tissue", "disease", "donor_status", "perturbation", "sex", "development_stage", "ancestry", "assay", "sample_kind", "sorted_cell_type", "organism"];
const SHOWN_AT_FIRST = 4;
/** Studies listed per answer: enough to tell which studies two groups have in common. */
const STUDY_ROWS = 200;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The fields that tell the sides of a healthy-and-diseased question apart. */
const SIDES = new Set(["donor_status", "disease", "disease_group"]);
const hrefFor = (where: unknown): string => (where ? `/search?where=${encodeURIComponent(JSON.stringify(where))}` : "/search");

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

// ── the conversation so far, kept for this tab ───────────────────────────────

interface Turn {
  said: string;
  to: string;
  cells: number;
}
const THREAD_KEY = "singlet.thread.v1";
function readThread(): Turn[] {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(THREAD_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Turn[]).filter((t) => t && typeof t.to === "string" && typeof t.said === "string") : [];
  } catch {
    return [];
  }
}
function writeThread(turns: Turn[]): void {
  try {
    window.sessionStorage.setItem(THREAD_KEY, JSON.stringify(turns));
  } catch {
    /* no storage: the conversation lasts for this page */
  }
}

/** What the visitor said, on the right, the way a message they sent is shown. */
function Said({ children, small }: { children: string; small?: boolean }) {
  return (
    <p className="flex justify-end">
      <span className={cn("max-w-[min(100%,620px)] rounded-[18px] rounded-br-[6px] bg-[var(--bar-track)] px-4 py-2.5", small ? "text-[14.5px] text-muted-foreground" : "text-[16.5px]")}>{children}</span>
    </p>
  );
}

/** Where the cells come from: the studies holding most of them. Their titles are fetched when the list is opened. */
function Sources({ answer }: { answer: CellAnswer }) {
  const [open, setOpen] = useState(false);
  const top = answer.studies.slice(0, 8);
  const ids = top.map((s) => s.gse_id);
  const { data } = useQuery({
    queryKey: ["study-titles", ids.join(" ")],
    queryFn: ({ signal }) => apiClient.search<StudyRow>({ q: ids.join(" "), level: "gse", limit: 20 }, signal),
    enabled: open && ids.length > 0,
    staleTime: 600_000,
  });
  const title = (id: string) => data?.data.find((r) => r.gse_id === id)?.title;
  if (!ids.length) return null;
  return (
    <details className="mt-10" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-[15px] text-muted-foreground hover:text-foreground tabular">
        Where they come from: {fmtInt(answer.totals.studies)} {answer.totals.studies === 1 ? "study" : "studies"}
      </summary>
      <ol className="mt-2 max-w-[720px]">
        {top.map((s, i) => (
          <li key={s.gse_id} className={cn("lp-hair", i > 0 && "border-t")}>
            <Link to={`/study/${s.gse_id}`} className="group grid grid-cols-[1fr_auto] items-baseline gap-x-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-[15.5px] font-medium underline-offset-4 group-hover:underline">{title(s.gse_id) ?? s.gse_id}</span>
                <span className="block font-mono text-[12.5px] text-muted-foreground">{s.gse_id}</span>
              </span>
              <span className="text-[14px] text-muted-foreground tabular">{fmtInt(s.cells)} cells</span>
            </Link>
          </li>
        ))}
      </ol>
      {answer.totals.studies > top.length && <p className="mt-2 text-[14px] text-muted-foreground tabular">and {fmtInt(answer.totals.studies - top.length)} more.</p>}
    </details>
  );
}

/** Before anything is asked: what can be asked. */
function Welcome() {
  // a few that differ in kind: a comparison, a tumor, a tissue, a plain cell type, and one side of a labelled pair
  const asks = [...new Set([...HERO_ASKS, LEAD_SEARCH.q, ...CONTRASTS.slice(0, 1).map((c) => c.b.q)])].slice(0, 5);
  return (
    <div className="mt-10 max-w-[760px]">
      <h2 className="lp-h3">Things to ask</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {asks.map((q) => (
          <li key={q} className="max-w-full">
            <Link to={searchDestination(q) ?? "/search"} state={{ said: q }} className="lp-pill !h-auto min-h-8 max-w-full !whitespace-normal !rounded-[16px] py-1.5">
              {q}
            </Link>
          </li>
        ))}
      </ul>
      <p className="lp-text mt-8">
        Say as much as you like: the cell type, the tissue, the disease, the sex or age of the donors, a treatment, how many cells you want. Say “not” to leave something out. Looking for a study by its title or accession instead?{" "}
        <Link to="/browse" className="lp-link">
          Browse the studies
        </Link>
      </p>
    </div>
  );
}

const Search = () => {
  const [sp] = useSearchParams();
  const location = useLocation();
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
  const here = `${location.pathname}${location.search}`;
  const state = (location.state ?? {}) as { said?: string; amount?: number; editing?: string };
  usePageMeta({ title: q ? `${q}: cells` : "Ask for cells", description: "Describe the single cells you need in plain English, see what the atlas holds, set groups side by side, and download exactly those cells.", path: "/search", noindex: asked });

  const { data, isPending, isFetching, isPlaceholderData, error } = useQuery({
    queryKey: ["cells", q, whereParam],
    queryFn: ({ signal }) => askCells({ q, where, limit: STUDY_ROWS }, signal),
    enabled: asked,
    staleTime: 300_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const answer = asked ? data : undefined;
  const settled = !!answer && !isPlaceholderData;
  const clauses = useMemo(() => (answer ? clausesOf(answer.query.where) : null), [answer]);

  // ── groups ────────────────────────────────────────────────────────────────
  const { groups, add, remove, rename, update, replaceAll, clear } = useGroups();
  const groupAnswers = useQueries({
    queries: groups.map((g) => ({
      queryKey: ["cells", null, JSON.stringify(g.where)],
      queryFn: ({ signal }: { signal: AbortSignal }) => askCells({ where: g.where, limit: STUDY_ROWS }, signal),
      staleTime: 300_000,
      retry: false,
    })),
  });
  const counted = groupAnswers.map((r) => r.data?.totals.cells ?? "").join(",");
  useEffect(() => {
    groups.forEach((g, i) => {
      const n = groupAnswers[i]?.data?.totals.cells;
      if (n !== undefined && n !== g.cells) update(g.id, { cells: n });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counted]);
  const keep = (drafts: GroupDraft[]) => {
    add(drafts.filter((d) => !groups.some((g) => sameWhere(g.where, d.where))));
    // on a narrow screen the groups are further down the page: go to them
    if (window.matchMedia("(max-width: 1023px)").matches) setTimeout(() => document.getElementById("get")?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  };
  const full = groups.length >= MAX_GROUPS;

  // ── the conversation ──────────────────────────────────────────────────────
  const [thread, setThread] = useState<Turn[]>([]);
  useEffect(() => setThread(readThread()), []);
  const described = answer && clauses ? describeCells(answer, clauses) : "";
  const said = state.said ?? q ?? thread.find((t) => t.to === here)?.said ?? (settled ? cap(described) : "");
  useEffect(() => {
    if (!asked || !settled || !said) return;
    setThread((prev) => {
      const at = prev.findIndex((t) => t.to === here);
      const turn = { said, to: here, cells: answer!.totals.cells };
      const next = at >= 0 ? [...prev.slice(0, at), turn] : [...prev, turn].slice(-8);
      writeThread(next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here, settled, said]);
  const now = thread.findIndex((t) => t.to === here);
  const earlier = asked ? (now >= 0 ? thread.slice(0, now) : thread) : [];

  // How many cells were asked for ("20,000 macrophages") stays with the conversation as it is narrowed.
  const wanted = state.amount ?? answer?.question?.amount ?? null;
  const go = (nextWhere: unknown, saidText: string, extra?: { amount?: number }) => navigate(hrefFor(nextWhere), { state: { said: saidText, editing: state.editing, amount: wanted ?? undefined, ...extra } });
  const narrow = (field: string, v: FacetValue) => clauses && go(whereOf([...clauses.filter((c) => !(c.field === field && !c.not)), { field, any: [v.value], not: false }]), `Only ${tidy(v.label ?? v.value)}`);
  const drop = (i: number) => clauses && go(whereOf(clauses.filter((_, k) => k !== i)), `Without ${clauseText(answer, clauses[i])}`);

  // ── what a message does ───────────────────────────────────────────────────
  const canNarrow = settled && answer!.totals.cells > 0;
  const [mode, setMode] = useState<"narrow" | "new">("narrow");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [more, setMore] = useState(false);
  useEffect(() => {
    setMode("narrow");
    setNote(null);
    setMore(false);
  }, [here]);
  const narrowing = canNarrow && mode === "narrow";

  const send = async (text: string) => {
    setNote(null);
    if (!narrowing) {
      const dest = searchDestination(text);
      if (dest) navigate(dest, dest.startsWith("/search") ? { state: { said: text } } : undefined);
      setSent((n) => n + 1);
      return;
    }
    setBusy(true);
    try {
      const r = await askCells({ q: text, where: answer!.query.where, limit: STUDY_ROWS });
      const read = r.question?.readings.length ?? 0;
      const amount = r.question?.amount;
      if (!read && !amount) {
        setNote(`I could not place “${text}”. Name a cell type, a tissue, a disease, a sex, an age or a treatment to narrow these cells, or switch to asking for different cells.`);
      } else {
        go(read ? r.query.where : answer!.query.where, text, amount ? { amount } : undefined);
        setSent((n) => n + 1);
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That could not be read.");
    } finally {
      setBusy(false);
    }
  };

  const reply = settled && answer!.totals.cells > 0 ? replyTo(answer!) : null;
  const ways = answer && clauses && answer.totals.cells > 0 ? narrowings(answer, clauses) : [];
  const sides = settled ? exclusiveGroups(answer!) : null;
  const several = clauses && answer && answer.totals.cells > 0 ? namedSeveral(clauses) : null;
  const kept = answer ? groups.find((g) => sameWhere(g.where, answer.query.where)) : undefined;
  const editing = state.editing ? groups.find((g) => g.id === state.editing) : undefined;
  const openGroup = (g: Group) => navigate(hrefFor(g.where), { state: { said: `Open ${g.name}`, editing: g.id } });
  const matchAll = (clause: Clause) => replaceAll(groups.map((g) => ({ ...g, where: withClause(g.where, clause) })));

  const composer = (
    <Composer
      key={`${here}-${sent}`}
      id="ask"
      size={asked ? "normal" : "large"}
      label={narrowing ? "Narrow these cells" : "Describe the cells you need"}
      placeholder={narrowing ? "Narrow them: only women, not cancer, over 60…" : asked ? "Describe other cells you need…" : "Describe the cells you need: the cell type, the tissue, the disease, who they come from…"}
      autoFocus={!asked}
      busy={busy}
      onSubmit={send}
      below={
        canNarrow ? (
          <span role="group" aria-label="What your message does" className="inline-flex items-center gap-x-4 whitespace-nowrap">
            <button type="button" className="lp-tool" aria-pressed={mode === "narrow"} onClick={() => setMode("narrow")}>
              Narrow these cells
            </button>
            <button type="button" className="lp-tool" aria-pressed={mode === "new"} onClick={() => setMode("new")}>
              New question
            </button>
          </span>
        ) : !asked ? (
          <span className="hidden sm:inline">Name two groups in one sentence to compare them.</span>
        ) : undefined
      }
    />
  );

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar search={false} />
      <main className="flex-1">
        <div className="container-site pt-8 pb-24 md:pt-12">
          <div className={cn("grid gap-x-14 gap-y-10", (asked || groups.length > 0) && "lg:grid-cols-[minmax(0,1fr)_400px]")}>
            <div className="min-w-0">
              {!asked ? (
                <>
                  <h1 className="lp-h2">What cells do you need?</h1>
                  <p className="lp-lede mt-3 max-w-[680px]">Describe them the way you would to a colleague. Name two groups in one sentence, such as healthy and diseased, and they are set side by side.</p>
                  <div className="mt-6 max-w-[760px]">{composer}</div>
                  <Welcome />
                </>
              ) : (
                <>
                  <h1 className="sr-only">Ask for cells</h1>
                  {groups.length > 0 && (
                    <p className="mb-5 lg:hidden">
                      <a href="#get" className="lp-link text-[15px] tabular">
                        Your {groups.length > 1 ? "comparison" : "group"}: {groups.length} {groups.length === 1 ? "group" : "groups"} kept
                      </a>
                    </p>
                  )}
                  {earlier.length > 0 && (
                    <ol className="mb-7 space-y-3" aria-label="Earlier in this conversation">
                      {earlier.map((t) => (
                        <li key={t.to}>
                          <Said small>{t.said}</Said>
                          <p className="mt-1 text-[14px] text-muted-foreground tabular">
                            <Link to={t.to} state={{ said: t.said }} className="inline-flex min-h-6 items-center underline-offset-4 hover:text-foreground hover:underline">
                              {t.cells > 0 ? `${fmtInt(t.cells)} cells` : "No cells as one set"}
                            </Link>
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}

                  {said && <Said>{said}</Said>}

                  <div className={cn("mt-5 transition-opacity", isFetching && "opacity-60")} aria-live="polite" aria-busy={isFetching || undefined}>
                    {error && !answer ? (
                      <p role="alert" className="text-[17px] leading-relaxed">
                        {(error as Error).message}
                      </p>
                    ) : isPending || !answer ? (
                      <p className="text-[17px] text-muted-foreground">Reading that…</p>
                    ) : (
                      <>
                        <p className="max-w-[760px] text-[17px] leading-relaxed">
                          {!clauses ? "Here is what that filter matches." : sides ? `I read that as ${describeCells(answer, clauses.filter((c) => !SIDES.has(c.field)))}, from ${sides.length === 2 ? "two" : sides.length} kinds of donor.` : (reply?.read ?? `I read that as ${described}.`)}
                        </p>

                        {/* What the question was read as: each part can be taken away. */}
                        {clauses && clauses.length > 0 && (
                          <ul className="mt-3 flex flex-wrap gap-2" aria-label="What was read">
                            {clauses.map((c, i) => (
                              <li key={`${c.field}-${i}`} className={cn("max-w-full", sides && SIDES.has(c.field) && "hidden")}>
                                <span className="lp-pill max-w-full !pr-1">
                                  <span className="text-muted-foreground">{c.not ? `not ${fieldName(c.field)}` : fieldName(c.field)}</span>
                                  <span className="truncate font-medium">{clauseText(answer, c)}</span>
                                  <button type="button" onClick={() => drop(i)} aria-label={`Take away ${fieldName(c.field)} ${clauseText(answer, c)}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground">
                                    <X size={14} />
                                  </button>
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {((answer.question?.unparsed ?? []).filter((w) => w.length > 2).length > 0 || answer.question?.note) && (
                          <p className="mt-3 max-w-[760px] text-[15px] leading-relaxed text-muted-foreground">
                            {answer.question?.note ?? `I did not use ${(answer.question?.unparsed ?? []).filter((w) => w.length > 2).map((w) => `“${w}”`).join(", ")}: the atlas does not record that, so it was left out.`}
                          </p>
                        )}

                        {answer.totals.cells > 0 ? (
                          <>
                            <p className="mt-7 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular">
                              <span className="font-semibold tracking-tight" style={{ fontSize: "clamp(34px, 4.4vw, 52px)", lineHeight: 1.05 }}>
                                {fmtInt(answer.totals.cells)}
                              </span>
                              <span className="text-[19px]">cells match</span>
                              <span className="text-[16px] text-muted-foreground">
                                from {fmtInt(answer.totals.samples)} samples in {fmtInt(answer.totals.studies)} {answer.totals.studies === 1 ? "study" : "studies"}
                                {answer.timing ? `, found in ${(answer.timing.total_ms / 1000).toFixed(2)}\u00a0s` : ""}
                              </span>
                            </p>
                            {reply && reply.facts.length > 0 && (
                              <ul className="mt-4 max-w-[760px] space-y-1.5 text-[15.5px] leading-relaxed text-muted-foreground">
                                {reply.facts.map((f) => (
                                  <li key={f}>{f}</li>
                                ))}
                              </ul>
                            )}

                            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
                              {editing && !sameWhere(editing.where, answer.query.where) && (
                                <button type="button" className="lp-btn-quiet" onClick={() => update(editing.id, { where: answer.query.where, cells: answer.totals.cells })}>
                                  Update “{editing.name}” to these cells
                                </button>
                              )}
                              {kept ? (
                                <span className="text-[15px] text-muted-foreground">Kept as “{kept.name}”.</span>
                              ) : (
                                <button type="button" className="lp-btn-quiet" disabled={full} onClick={() => keep([{ name: nameFor(answer, answer.query.where, groups), where: answer.query.where, cells: answer.totals.cells }])}>
                                  Keep as a group
                                </button>
                              )}
                              {several && (
                                <button type="button" className="lp-link text-[15px]" disabled={full} onClick={() => keep(splitBy(answer, clauses!, several.field, several.any.map((v) => ({ value: v, label: labelOf(answer, several.field, v) }))))}>
                                  Compare {several.any.map((v) => labelOf(answer, several.field, v)).join(" with ")} as groups
                                </button>
                              )}
                              <a href="#get" className="lp-link text-[15px] lg:hidden">
                                Get these cells
                              </a>
                            </div>
                            {!kept && groups.length === 0 && <p className="mt-2 text-[14px] text-muted-foreground">Kept groups are compared with each other and download together as one file.</p>}

                            {ways.length > 0 && (
                              <section aria-labelledby="narrow" className="mt-10">
                                <h2 id="narrow" className="lp-h3">
                                  Narrow it down
                                </h2>
                                <dl className="mt-2">
                                  {(more ? ways : ways.slice(0, SHOWN_AT_FIRST)).map((w, i) => (
                                    <div key={w.field} className={cn("grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[120px_1fr] lp-hair", i > 0 && "border-t")}>
                                      <dt className="pt-1 text-[15px] text-muted-foreground">{cap(fieldName(w.field))}</dt>
                                      <dd className="flex flex-wrap items-center gap-2">
                                        {w.values.map((v) => (
                                          <button key={v.value} type="button" onClick={() => narrow(w.field, v)} className="lp-pill" title={`${fmtInt(v.cells)} cells`}>
                                            <span className="max-w-[240px] truncate">{tidy(v.label ?? v.value)}</span>
                                            <span className="text-muted-foreground tabular">{Math.max(1, Math.round((v.cells / answer.totals.cells) * 100))}%</span>
                                          </button>
                                        ))}
                                        <button
                                          type="button"
                                          className="lp-tool px-1"
                                          disabled={full}
                                          title={`One group for each of ${w.values.slice(0, 4).map((v) => tidy(v.label ?? v.value)).join(", ")}`}
                                          onClick={() => keep(splitBy(answer, clauses!, w.field, w.values.slice(0, 4)))}
                                        >
                                          Compare as groups
                                        </button>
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
                              <details className="mt-4 max-w-[720px]">
                                <summary className="cursor-pointer text-[15px] text-muted-foreground hover:text-foreground">How far to trust the labels</summary>
                                <ul className="mt-3 list-disc space-y-2 pl-5 text-[14.5px] leading-relaxed text-muted-foreground">
                                  {answer.caveats!.map((c) => (
                                    <li key={c}>{c}</li>
                                  ))}
                                </ul>
                              </details>
                            )}
                          </>
                        ) : sides ? (
                          <div className="mt-6 max-w-[760px]">
                            <p className="text-[17px] leading-relaxed">You asked for {sides.length === 2 ? "two" : sides.length} kinds of donor, so here they are as groups to compare:</p>
                            <ul className="mt-3">
                              {sides.map((g, i) => (
                                <li key={g.name} className={cn("flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 lp-hair", i > 0 && "border-t")}>
                                  <span className="text-[17px] font-semibold">{g.name}</span>
                                  <span className="text-[15px] text-muted-foreground tabular">
                                    {g.cells == null ? "" : g.cells > 0 ? `${fmtInt(g.cells)} cells` : "no cells with all of that"}
                                    <Link to={hrefFor(g.where)} state={{ said: `Open ${g.name}` }} className="lp-link ml-4">
                                      Open
                                    </Link>
                                  </span>
                                </li>
                              ))}
                            </ul>
                            {sides.every((d) => groups.some((g) => sameWhere(g.where, d.where))) ? (
                              <p className="mt-4 text-[15px] text-muted-foreground">Both are in your comparison.</p>
                            ) : (
                              <button type="button" className="lp-btn-primary mt-5" disabled={full} onClick={() => keep(sides)}>
                                Set them side by side
                              </button>
                            )}
                            {sides.some((g) => g.cells === 0) && <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">Open a group with no cells to see which part of the question to take away. {notRecorded(answer).join(" ")}</p>}
                          </div>
                        ) : (
                          <div className="mt-6 max-w-[680px]">
                            <p className="text-[17px] leading-relaxed">Nothing in the atlas matches all of that together. Take one part away above. This is what each part costs:</p>
                            <ul className="mt-3 space-y-1.5 text-[15.5px] tabular">
                              {whyEmpty(answer).map((r) => (
                                <li key={r.filter}>
                                  Without <span className="font-medium">{r.filter}</span>: {fmtInt(r.cells)} cells
                                </li>
                              ))}
                            </ul>
                            {notRecorded(answer).length > 0 && <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">{notRecorded(answer).join(" ")} A cell whose study did not record something cannot match on it.</p>}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="sticky bottom-0 z-10 -mx-2 mt-10 bg-gradient-to-t from-background from-70% to-transparent px-2 pb-3 pt-8">
                    {note && (
                      <p role="status" className="mb-3 max-w-[760px] text-[15px] leading-relaxed">
                        {note}
                      </p>
                    )}
                    <div className="max-w-[760px]">{composer}</div>
                  </div>
                </>
              )}
            </div>

            {groups.length > 0 ? (
              <Comparison
                groups={groups}
                answers={groupAnswers.map((r) => r.data)}
                onRename={rename}
                onRemove={remove}
                onOpen={openGroup}
                onMatch={matchAll}
                onClear={clear}
              />
            ) : (
              settled && answer!.totals.cells > 0 && <GetCells answer={answer!} described={described} wanted={wanted} />
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Search;
