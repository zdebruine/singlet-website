/**
 * Scores a reader of cell questions against the hand-written set (./questions.json). Pure: the caller supplies the reader and a counter.
 *
 * Per question:
 *  - filter: the filter read is the one written by hand (both sides, in order, for a comparison). Values compare as sets; ranges as
 *    half-open bounds to two decimals; `donor_status=healthy` and `disease=PATO:0000461` are the same filter (fields.ts says so).
 *  - silent: words of the question that are neither part of a reading nor shown as not used. Function words are not counted.
 *  - unused: the words the set says must be shown as not used are shown.
 *  - extras: the amount, balance and matched-controls request, where the set names them.
 *  - empty: the reading finds no cells where the hand-written filter finds some (counted on the atlas fixture).
 * A question is right when filter, unused and extras are all right and no word was dropped silently.
 */
import type { Expr, Leaf } from "../../../functions/_shared/cells/query";

export interface Question {
  id: string;
  type: string;
  q: string;
  where?: string[];
  or?: string[][];
  groups?: { a: string[]; b: string[] };
  unused?: string[];
  amount?: number;
  balance?: string[] | true;
  match?: boolean;
}

/** What a reader returns for scoring. */
export interface Readout {
  where: Expr | null;
  groups?: { a: Expr | null; b: Expr | null } | null;
  /** words shown as not used */
  unused: string[];
  /** words the reading used (filters, amounts, comparison and balance words) */
  used: string[];
  amount?: number | null;
  balance?: string[] | true | null;
  match?: boolean;
}

export type Reader = (q: string) => Readout;
/** cells a filter matches; throws for a filter the data cannot take */
export type Counter = (where: Expr | null) => number;

export const TYPES = ["single", "synonym", "drug", "gene", "negation", "age", "or", "compare", "matched", "amount", "typo", "impossible"] as const;

/** Every third question of each type is kept aside: improvements are made against the rest. */
export function splitOf(all: Question[]): Map<string, "dev" | "held"> {
  const out = new Map<string, "dev" | "held">();
  const seen = new Map<string, number>();
  for (const q of all) {
    const k = seen.get(q.type) ?? 0;
    seen.set(q.type, k + 1);
    out.set(q.id, k % 3 === 2 ? "held" : "dev");
  }
  return out;
}

// ── filters as canonical strings ────────────────────────────────────────────

const r2 = (x: number) => Math.round(x * 100) / 100;

/** "field=a|b", "field>=a", "!field=a", "age_years=20..40" */
export function leafOf(s: string): { leaf: Leaf; negated: boolean; superset: boolean } {
  const m = /^(!?)([a-z_]+)(>=|=)(.*)$/.exec(s.trim());
  if (!m) throw new Error(`bad leaf: ${s}`);
  const [, neg, field, op, rest] = m;
  const range = /^(-?[\d.]*)\.\.(-?[\d.]*)$/.exec(rest);
  const leaf: Leaf = range
    ? { field, ...(range[1] ? { min: Number(range[1]) } : {}), ...(range[2] ? { max: Number(range[2]) } : {}) }
    : { field, any: rest.split("|") };
  return { leaf, negated: !!neg, superset: op === ">=" };
}

function leafKey(l: Leaf): string {
  let field = l.field;
  let any = l.any ? [...l.any] : null;
  // healthy donors are the disease term normal (fields.ts donor_status)
  if (field === "donor_status" && any?.length === 1 && any[0] === "healthy") (field = "disease"), (any = ["PATO:0000461"]);
  if (any) return `${field}=${[...new Set(any)].sort().join("|")}`;
  // ranges: half-open; "under 18" is read as max 17.9999, written ..18
  const lo = l.min != null ? r2(l.min) : "";
  const hi = l.max != null ? r2(l.max) : "";
  return `${field}=${lo}..${hi}`;
}

/** An expression as a canonical string: AND and OR children sorted, NOT kept, nested ANDs flattened. */
export function canon(e: Expr | null): string {
  if (!e) return "";
  if ("and" in e) {
    const kids = e.and.flatMap((k) => ("and" in k ? k.and : [k])).map(canon).filter(Boolean);
    const u = [...new Set(kids)].sort();
    return u.length === 1 ? u[0] : `AND(${u.join(",")})`;
  }
  if ("or" in e) {
    const u = [...new Set(e.or.map(canon))].sort();
    return u.length === 1 ? u[0] : `OR(${u.join(",")})`;
  }
  if ("not" in e) return `NOT(${canon(e.not)})`;
  return leafKey(e as Leaf);
}

/** The hand-written leaves as an expression, and the leaves that only need to contain their values. */
export function expected(where: string[] | undefined, or?: string[][]): { expr: Expr | null; supersets: Map<string, string[]> } {
  const supersets = new Map<string, string[]>();
  const one = (s: string): Expr => {
    const { leaf, negated, superset } = leafOf(s);
    if (superset) supersets.set(leaf.field, leaf.any ?? []);
    return negated ? { not: leaf } : leaf;
  };
  const parts: Expr[] = (where ?? []).map(one);
  if (or?.length) parts.push({ or: or.map((g) => (g.length === 1 ? one(g[0]) : { and: g.map(one) })) });
  return { expr: parts.length === 0 ? null : parts.length === 1 ? parts[0] : { and: parts }, supersets };
}

/** Whether `got` is the hand-written filter; a `>=` leaf matches any leaf of its field that holds at least its values. */
export function sameFilter(got: Expr | null, want: { expr: Expr | null; supersets: Map<string, string[]> }): boolean {
  if (!want.supersets.size) return canon(got) === canon(want.expr);
  const fix = (e: Expr | null): Expr | null => {
    if (!e) return e;
    if ("and" in e) return { and: e.and.map((k) => fix(k)!) };
    if ("or" in e) return { or: e.or.map((k) => fix(k)!) };
    if ("not" in e) return { not: fix(e.not)! };
    const need = want.supersets.get((e as Leaf).field);
    return need && need.every((v) => (e as Leaf).any?.includes(v)) ? { field: (e as Leaf).field, any: need } : e;
  };
  return canon(fix(got)) === canon(want.expr);
}

// ── words ───────────────────────────────────────────────────────────────────

/** Words that carry no filter by themselves; everything else must be used or shown as not used. */
const FUNCTION = new Set(
  (
    "a an the of from in on at to for with and by as that which are is were was be been all any some me show find get give list please i need " +
    "want would like just cells cell samples sample studies study donors donor patients patient people individuals subjects tissue tissues " +
    "derived who have has having their its those these there data dataset datasets or not but no without excluding except exclude non also " +
    "each them they set"
  ).split(" ")
);

export function words(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .split(/[\s,;:!?()"/]+/)
    .map((w) => w.replace(/^'+|'+$/g, "").replace(/'s$/, "").replace(/\.$/, ""))
    .filter(Boolean);
}

const stem = (w: string) => w.replace(/(?:ies)$/, "y").replace(/(?:es|s)$/, "");

/** Words of the question the reading neither used nor showed as not used. */
export function silentlyDropped(q: string, r: Readout): string[] {
  const seen = new Set([...r.used, ...r.unused].flatMap(words).flatMap((w) => [w, stem(w), ...w.split("-"), ...w.split("-").map(stem)]));
  return words(q).filter((w) => {
    if (FUNCTION.has(w)) return false;
    const parts = w.split("-").filter((p) => !FUNCTION.has(p));
    return !(seen.has(w) || seen.has(stem(w)) || (parts.length > 0 && parts.every((p) => seen.has(p) || seen.has(stem(p)) || FUNCTION.has(p))));
  });
}

// ── one question, and the whole set ─────────────────────────────────────────

export interface Result {
  id: string;
  type: string;
  split: "dev" | "held";
  q: string;
  filter: boolean;
  unused: boolean;
  extras: boolean;
  silent: string[];
  /** the reading finds no cells where the hand-written filter finds some */
  wrongEmpty: boolean;
  /** the reading finds no cells (or the filter was refused) */
  empty: boolean;
  right: boolean;
  got: string;
  want: string;
}

const sideCount = (count: Counter, e: Expr | null): number => {
  try {
    return count(e);
  } catch {
    return 0;
  }
};

export function scoreOne(x: Question, split: "dev" | "held", r: Readout, count: Counter): Result {
  let filter: boolean;
  let got: string;
  let want: string;
  let emptyGot: boolean;
  let emptyWant: boolean;
  if (x.groups) {
    const a = expected(x.groups.a);
    const b = expected(x.groups.b);
    filter = !!r.groups && sameFilter(r.groups.a, a) && sameFilter(r.groups.b, b);
    got = r.groups ? `A: ${canon(r.groups.a)} | B: ${canon(r.groups.b)}` : `(one filter) ${canon(r.where)}`;
    want = `A: ${canon(a.expr)} | B: ${canon(b.expr)}`;
    emptyGot = r.groups ? sideCount(count, r.groups.a) === 0 || sideCount(count, r.groups.b) === 0 : sideCount(count, r.where) === 0;
    emptyWant = sideCount(count, a.expr) === 0 || sideCount(count, b.expr) === 0;
  } else {
    const w = expected(x.where, x.or);
    filter = !r.groups && sameFilter(r.where, w);
    got = r.groups ? `A: ${canon(r.groups.a)} | B: ${canon(r.groups.b)}` : canon(r.where);
    want = canon(w.expr);
    emptyGot = r.groups ? sideCount(count, r.groups.a) === 0 : sideCount(count, r.where) === 0;
    emptyWant = sideCount(count, w.expr) === 0;
  }
  const shown = new Set(r.unused.flatMap(words));
  const unused = (x.unused ?? []).every((w) => shown.has(w.toLowerCase()));
  const balanceOk =
    x.balance === undefined ||
    (x.balance === true ? r.balance === true || (Array.isArray(r.balance) && r.balance.length > 0) : Array.isArray(r.balance) && x.balance.every((f) => (r.balance as string[]).includes(f)));
  const extras = (x.amount === undefined || r.amount === x.amount) && balanceOk && (!x.match || r.match === true);
  const silent = silentlyDropped(x.q, r);
  return {
    id: x.id,
    type: x.type,
    split,
    q: x.q,
    filter,
    unused,
    extras,
    silent,
    empty: emptyGot,
    wrongEmpty: emptyGot && !emptyWant,
    right: filter && unused && extras && silent.length === 0,
    got,
    want,
  };
}

export interface Summary {
  n: number;
  right: number;
  filter: number;
  silent: number;
  wrongEmpty: number;
}

export function summarize(rs: Result[]): Summary {
  return {
    n: rs.length,
    right: rs.filter((r) => r.right).length,
    filter: rs.filter((r) => r.filter).length,
    silent: rs.filter((r) => r.silent.length > 0).length,
    wrongEmpty: rs.filter((r) => r.wrongEmpty).length,
  };
}

export function scoreAll(all: Question[], reader: Reader, count: Counter): Result[] {
  const split = splitOf(all);
  return all.map((x) => scoreOne(x, split.get(x.id)!, reader(x.q), count));
}

/** A table of the scores by type, dev and held-out apart, as Markdown. */
export function table(rs: Result[], label = "score"): string {
  const pct = (a: number, n: number) => (n ? `${Math.round((100 * a) / n)}%` : "-");
  const row = (name: string, part: Result[]) => {
    const s = summarize(part);
    return `| ${name} | ${s.n} | ${s.right} (${pct(s.right, s.n)}) | ${s.filter} (${pct(s.filter, s.n)}) | ${s.silent} | ${s.wrongEmpty} |`;
  };
  const lines = [`| ${label}: type | questions | right | filter right | words dropped silently | empty, should not be |`, "|---|---|---|---|---|---|"];
  for (const t of TYPES) lines.push(row(t, rs.filter((r) => r.type === t)));
  lines.push(row("**all, dev**", rs.filter((r) => r.split === "dev")));
  lines.push(row("**all, held out**", rs.filter((r) => r.split === "held")));
  lines.push(row("**all**", rs));
  return lines.join("\n");
}
