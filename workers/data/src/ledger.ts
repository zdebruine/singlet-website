/**
 * One ledger of what each person costs per UTC calendar month, in micro-dollars (functions/_shared/usage-cap.ts has the limits,
 * docs/USAGE-CAP.md the prices).
 *
 * `CidxQuota` is the Durable Object behind it, one instance per payer: `acct:<user>`, `web:<browser id>`, `direct:<address hash>` or
 * `net:<address hash>`. A signed-out request has two payers, its own and the network's, and stops when either is used up.
 *
 * A request reserves an estimate before its work and settles to what it cost after. A reservation is admitted while what is used plus what
 * is held is under the limit, so any number of parallel requests passes the limit by at most one request's own maximum ($0.01).
 */
import { CidxError } from "./cidx";
import type { Payer, Subject } from "./limits";
import { allowanceHeldBody, allowanceUsedBody, usageMonth, usagePercent, usageResetsAt, type AllowanceUsedBody } from "../../../functions/_shared/usage-cap";

/** Durable Object list prices in micro-dollars: one call, one stored row. */
const DO_CALL = 0.15;
const DO_ROW = 1;
/** Holds under this are kept in memory only: writing one would cost more than losing one to an eviction matters. */
export const HOLD_STORED_MIN = 100;
/** A hold this old belongs to a request that died before it settled. Its Worker time was spent, so it is counted in full. */
export const HOLD_TTL_MS = 15 * 60_000;
/** The first use of a payer in a month also writes the alarm that erases the object when the month is over. */
export const OBJECT_SETUP_MICROS = 2 * DO_ROW + DO_CALL;

export interface LedgerReply {
  ok: boolean;
  used: number;
  held: number;
  /** the object has no alarm yet: the next stored change sets one */
  fresh?: boolean;
}

interface Month {
  month: string;
  used: number;
  holds: Record<string, { m: number; at: number }>;
  /** the alarm that erases this object is set */
  alarm?: boolean;
}

interface LedgerBody {
  id?: string;
  micros?: number;
  /** settle: everything this id reserved, so a hold that lapsed meanwhile is corrected instead of counted twice */
  reserved?: number;
  limit?: number;
  /** tests */
  now?: number;
}

interface DurableObjectStateLike {
  storage: {
    get<T>(k: string): Promise<T | undefined>;
    put(k: string, v: unknown): Promise<void>;
    deleteAll?(): Promise<void>;
    setAlarm?(at: number): Promise<void>;
  };
}

interface Day {
  day: string;
  studies: string[];
  spent: number;
}
interface DayBody {
  gse?: string;
}
export interface DayReply {
  ok: boolean;
  count?: number;
  spent?: number;
}

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
export function nextUtcDay(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** The class keeps its first name and migration tag; its old daily counters (storage key "u") are no longer read. */
export class CidxQuota {
  private loading: Promise<Month | null> | null = null;
  private cur: Month | null = null;

  constructor(private state: DurableObjectStateLike) {}

  /** The month's state. Everything after the load is synchronous up to the write, so requests cannot interleave. */
  private async month(now: number): Promise<Month> {
    this.loading ??= this.state.storage.get<Month>("m").then((v) => (this.cur = v ?? null));
    await this.loading.catch((e) => {
      this.loading = null;
      throw e;
    });
    const month = usageMonth(now);
    // a request running over midnight keeps its hold; the new month starts at nothing used
    if (this.cur?.month !== month) this.cur = { month, used: 0, holds: this.cur?.holds ?? {} };
    const s = this.cur;
    for (const [id, h] of Object.entries(s.holds)) {
      if (now - h.at < HOLD_TTL_MS) continue;
      if (h.m >= HOLD_STORED_MIN) s.used += h.m;
      delete s.holds[id];
    }
    return s;
  }

  private async save(s: Month, now: number): Promise<void> {
    const first = !s.alarm;
    s.alarm = true;
    const stored = Object.fromEntries(Object.entries(s.holds).filter(([, h]) => h.m >= HOLD_STORED_MIN));
    await this.state.storage.put("m", { ...s, holds: stored });
    if (first) await this.state.storage.setAlarm?.(usageResetsAt(now) + Math.floor(Math.random() * 3_600_000));
  }

  /** Daily counters (objects named `day:<payer>` and `global:spend`): today's studies or spend, erased at the next UTC midnight. */
  private async daily(op: string, b: LedgerBody & DayBody, now: number): Promise<Response> {
    const day = utcDay(now);
    let d = await this.state.storage.get<Day>("d");
    const fresh = !d || d.day !== day;
    if (!d || d.day !== day) d = { day, studies: [], spent: 0 };
    const save = async () => {
      await this.state.storage.put("d", d);
      if (fresh) await this.state.storage.setAlarm?.(nextUtcDay(now) + Math.floor(Math.random() * 600_000));
    };
    if (op === "/study") {
      const gse = String(b.gse ?? "");
      if (!/^GSE\d{1,9}$/.test(gse)) return Response.json({ ok: false }, { status: 400 });
      if (d.studies.includes(gse)) return Response.json({ ok: true, count: d.studies.length } satisfies DayReply);
      if (d.studies.length >= (b.limit ?? Infinity)) return Response.json({ ok: false, count: d.studies.length } satisfies DayReply, { status: 429 });
      d.studies.push(gse);
      await save();
      return Response.json({ ok: true, count: d.studies.length } satisfies DayReply);
    }
    // "/spend": add today's spend (micro-dollars) and say whether it is still under the limit
    const micros = Math.max(0, Number(b.micros) || 0);
    if (micros > 0) {
      d.spent += micros;
      await save();
    }
    return Response.json({ ok: d.spent < (b.limit ?? Infinity), spent: d.spent } satisfies DayReply);
  }

  async fetch(request: Request): Promise<Response> {
    const op = new URL(request.url).pathname;
    const b = (await request.json()) as LedgerBody;
    const now = b.now ?? Date.now();
    if (op === "/study" || op === "/spend") return this.daily(op, b as LedgerBody & DayBody, now);
    const micros = Math.max(0, Number(b.micros) || 0);
    const s = await this.month(now);
    const held = () => Object.values(s.holds).reduce((n, h) => n + h.m, 0);
    const reply = (ok = true) => Response.json({ ok, used: s.used, held: held(), fresh: !s.alarm } satisfies LedgerReply, { status: ok ? 200 : 429 });
    const id = String(b.id ?? "");
    switch (op) {
      case "/status":
        return reply();
      case "/reserve": {
        // its own earlier hold does not count against a request: once admitted it may finish
        if (s.used + held() - (s.holds[id]?.m ?? 0) >= (b.limit ?? Infinity)) return reply(false);
        const h = (s.holds[id] = { m: (s.holds[id]?.m ?? 0) + micros, at: now });
        const answer = reply();
        if (h.m >= HOLD_STORED_MIN) await this.save(s, now);
        return answer;
      }
      case "/settle": {
        const reserved = Math.max(0, Number(b.reserved) || 0);
        const lapsed = !s.holds[id] && reserved >= HOLD_STORED_MIN;
        const nothing = micros === 0 && reserved < HOLD_STORED_MIN;
        delete s.holds[id];
        s.used = Math.max(0, s.used + micros - (lapsed ? reserved : 0));
        const answer = reply();
        if (!nothing) await this.save(s, now);
        return answer;
      }
      case "/charge":
        if (s.used + held() >= (b.limit ?? Infinity)) return reply(false);
      // falls through
      case "/add": {
        s.used += micros;
        const answer = reply();
        await this.save(s, now);
        return answer;
      }
      case "/refund":
        s.used = Math.max(0, s.used - micros);
        await this.save(s, now);
        return reply();
      default:
        return Response.json({ ok: false }, { status: 404 });
    }
  }

  /** After the month is over nothing is kept. An object used again since then waits for the end of its new month. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const d = await this.state.storage.get<Day>("d");
    if (d && d.day === utcDay(now)) {
      await this.state.storage.setAlarm?.(nextUtcDay(now) + 60_000);
      return;
    }
    const s = await this.state.storage.get<Month>("m");
    if (s && s.month === usageMonth(now)) {
      await this.state.storage.setAlarm?.(usageResetsAt(now) + 60_000);
      return;
    }
    await this.state.storage.deleteAll?.();
    this.cur = null;
    this.loading = null;
  }
}

// ── the caller's side ───────────────────────────────────────────────────────

export interface QuotaNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> };
}

export class AllowanceUsed extends CidxError {
  readonly body: AllowanceUsedBody;
  constructor(body: AllowanceUsedBody) {
    super(429, body.error, body.message);
    this.body = body;
  }
}

/** Payers this isolate knows to be used up, so refusing them again costs no ledger call. */
const exhausted = new Map<string, number>();
const EXHAUSTED_TTL_MS = 10 * 60_000;

export function clearExhausted(): void {
  exhausted.clear();
}
export function anyExhausted(): boolean {
  return exhausted.size > 0;
}
export function isExhausted(payers: Payer[], now = Date.now()): boolean {
  return payers.some((p) => (exhausted.get(p.id) ?? 0) > now);
}
function remember(p: Payer, now: number): void {
  if (exhausted.size > 5000) exhausted.clear();
  exhausted.set(p.id, Math.min(now + EXHAUSTED_TTL_MS, usageResetsAt(now)));
}

type Op = "status" | "reserve" | "settle" | "charge" | "add" | "refund";

async function call(ns: QuotaNamespaceLike, p: Payer, op: Op, body: LedgerBody): Promise<LedgerReply | null> {
  try {
    const res = await ns.get(ns.idFromName(p.id)).fetch(`https://quota/${op}`, { method: "POST", body: JSON.stringify({ ...body, limit: p.limit }) });
    return res.status === 200 || res.status === 429 ? ((await res.json()) as LedgerReply) : null;
  } catch {
    return null; // the ledger is unreachable: let the request through, its own caps still hold
  }
}

export interface UsageState {
  signed_in: boolean;
  /** of the payer nearest its limit */
  percent: number | null;
  /** of what everyone signed out on this network shares; null when signed in */
  shared_percent: number | null;
  resets_at: string;
}

/** What one request owes: reserve before the work, settle after. Amounts are micro-dollars. */
export class Meter {
  private need = 0;
  private held = 0;
  /** what each payer granted (a payer the ledger could not reach granted nothing, and is settled as such) */
  private granted = new Map<string, number>();
  private calls = 0;
  private rows = 0;
  private setup = 0;
  private replies = new Map<string, LedgerReply>();

  constructor(
    private ns: QuotaNamespaceLike | null | undefined,
    readonly subject: Subject,
    private waitUntil: (p: Promise<unknown>) => void,
    readonly id: string = crypto.randomUUID()
  ) {}

  private async ask(op: Op, body: LedgerBody): Promise<[Payer, LedgerReply | null][]> {
    const payers = this.subject.payers;
    this.calls += payers.length;
    return Promise.all(
      payers.map(async (p): Promise<[Payer, LedgerReply | null]> => {
        const r = await call(this.ns!, p, op, body);
        if (r) this.replies.set(p.id, r);
        return [p, r];
      })
    );
  }

  /** The refusal when a payer said no: the month is used up (remembered), or the rest of it is held by requests still running. */
  private refusal(answers: [Payer, LedgerReply | null][]): AllowanceUsed | null {
    const now = Date.now();
    let held: number | null = null;
    let used = false;
    for (const [p, r] of answers) {
      if (!r || r.ok) continue;
      if (r.used >= p.limit) {
        used = true;
        remember(p, now);
      } else held = Math.max(held ?? 0, usagePercent(r.used, p.limit));
    }
    if (used) return this.usedUp();
    return held === null ? null : new AllowanceUsed(allowanceHeldBody(this.subject.signedIn, held, now));
  }

  private usedUp(): AllowanceUsed {
    return new AllowanceUsed(allowanceUsedBody(this.subject.signedIn));
  }

  /** Make room for `micros` more. Throws AllowanceUsed (429) when a payer has nothing left. A step the first hold already covers asks nothing. */
  async reserve(micros: number): Promise<void> {
    if (!this.ns) return;
    if (isExhausted(this.subject.payers)) throw this.usedUp();
    this.need += micros;
    const more = this.need - this.held;
    if (more <= 0) return;
    const answers = await this.ask("reserve", { id: this.id, micros: more });
    this.held += more;
    for (const [p, r] of answers) {
      if (!r?.ok) continue;
      const g = (this.granted.get(p.id) ?? 0) + more;
      this.granted.set(p.id, g);
      if (g >= HOLD_STORED_MIN) this.rows++;
      if (r.fresh) this.setup = OBJECT_SETUP_MICROS * this.subject.payers.length;
    }
    const no = this.refusal(answers);
    if (no) {
      this.settle(0);
      throw no;
    }
  }

  /** Take over a reservation made by an earlier call with the same id. */
  resume(reserved: number): void {
    this.held = Math.max(reserved, 1e-9);
    if (reserved > 0) for (const p of this.subject.payers) this.granted.set(p.id, reserved);
    this.calls = this.subject.payers.length;
  }

  /** What the ledger itself costs this request, with one more round of calls that store a row. */
  private overhead(): number {
    const n = this.subject.payers.length;
    return (this.calls + n) * DO_CALL + (this.rows + n) * DO_ROW + this.setup;
  }

  /** Replace the reservation by the actual cost (0: nothing was done), after the answer is on its way. */
  settle(micros: number): void {
    if (!this.ns || !this.held) return;
    const granted = this.granted;
    const cost = micros > 0 ? micros + this.overhead() : 0;
    this.granted = new Map();
    this.held = this.need = 0;
    this.waitUntil(Promise.all(this.subject.payers.map((p) => (cost || granted.has(p.id) ? call(this.ns!, p, "settle", { id: this.id, reserved: granted.get(p.id) ?? 0, micros: cost }) : null))));
  }

  /** Check and charge in one step, for work with a known price. */
  async charge(micros: number): Promise<void> {
    if (!this.ns) return;
    if (isExhausted(this.subject.payers)) throw this.usedUp();
    const cost = micros + this.overhead();
    const answers = await this.ask("charge", { micros: cost });
    const no = this.refusal(answers);
    if (!no) return;
    // nothing will be done, so the payer that said yes gets it back
    this.waitUntil(Promise.all(answers.map(([p, r]) => (r?.ok ? call(this.ns!, p, "refund", { micros: cost }) : null))));
    throw no;
  }

  /** Charge without refusing; remembers a payer this used up. */
  async add(micros: number): Promise<void> {
    if (!this.ns) return;
    for (const [p, r] of await this.ask("add", { micros: micros + this.overhead() })) if (r && r.used >= p.limit) remember(p, Date.now());
  }

  async status(): Promise<UsageState> {
    if (this.ns) await this.ask("status", {});
    return this.state();
  }

  state(now = Date.now()): UsageState {
    const of = (p: Payer) => {
      const r = this.replies.get(p.id);
      return r ? usagePercent(r.used + r.held, p.limit) : null;
    };
    const all = this.subject.payers.map(of).filter((x): x is number => x !== null);
    const net = this.subject.payers.find((p) => p.id.startsWith("net:"));
    return {
      signed_in: this.subject.signedIn,
      percent: all.length ? Math.max(...all) : null,
      shared_percent: net ? of(net) : null,
      resets_at: new Date(usageResetsAt(now)).toISOString(),
    };
  }
}

// ── daily counters: studies per person, and the site-wide ceiling on paid work ──

/** Studies this isolate has already let a person open today, so a repeat costs no ledger call. Key: `<who>|<day>`. */
const opened = new Map<string, Set<string>>();

export function clearDaily(): void {
  opened.clear();
  spend.pending = 0;
  spend.flushedAt = 0;
  spend.over = 0;
}

export type StudyAnswer = { ok: true } | { ok: false; count: number };

/**
 * Count one study opened by `who` today (its manifest was fetched) against `limit` studies a day. A study already counted is free.
 * Fails open: when the ledger cannot be reached the study is served.
 */
export async function openStudy(ns: QuotaNamespaceLike | null | undefined, who: string, gse: string, limit: number, now = Date.now()): Promise<StudyAnswer> {
  if (!ns) return { ok: true };
  const key = `${who}|${utcDay(now)}`;
  const seen = opened.get(key);
  if (seen?.has(gse)) return { ok: true };
  let reply: DayReply | null = null;
  try {
    const res = await ns.get(ns.idFromName(`day:${who}`)).fetch("https://quota/study", { method: "POST", body: JSON.stringify({ gse, limit, now }) });
    if (res.status === 200 || res.status === 429) reply = (await res.json()) as DayReply;
  } catch {
    /* fail open */
  }
  if (reply && !reply.ok) return { ok: false, count: reply.count ?? limit };
  if (opened.size > 20_000) opened.clear();
  (opened.get(key) ?? opened.set(key, new Set()).get(key)!).add(gse);
  return { ok: true };
}

/** Spend this isolate has not yet reported, and whether the ceiling was reached (until when). */
const spend = { pending: 0, flushedAt: 0, over: 0 };
/** Report spend at least this often, or once this much has gathered. */
export const SPEND_FLUSH_MS = 30_000;
export const SPEND_FLUSH_MICROS = 2_000;

/** True when today's paid work across everyone has reached the ceiling (as this isolate last heard). */
export function ceilingReached(now = Date.now()): boolean {
  return spend.over > now;
}

/**
 * Add paid work this isolate did to today's site-wide total, reporting it in batches. When the total reaches `limitMicros`, paid work
 * stops for everyone until the next UTC day (each isolate rechecks a minute later, so a raised ceiling takes effect).
 */
export function noteSpend(ns: QuotaNamespaceLike | null | undefined, micros: number, limitMicros: number, waitUntil: (p: Promise<unknown>) => void, now = Date.now()): void {
  if (!ns || !(limitMicros > 0)) return;
  spend.pending += Math.max(0, micros);
  const due = spend.pending >= SPEND_FLUSH_MICROS || now - spend.flushedAt >= SPEND_FLUSH_MS || spend.over > 0;
  if (!due) return;
  const add = spend.pending;
  spend.pending = 0;
  spend.flushedAt = now;
  waitUntil(
    (async () => {
      try {
        const res = await ns.get(ns.idFromName("global:spend")).fetch("https://quota/spend", { method: "POST", body: JSON.stringify({ micros: add, limit: limitMicros, now }) });
        const r = (await res.json()) as DayReply;
        spend.over = r.ok ? 0 : Math.min(now + 60_000, nextUtcDay(now));
      } catch {
        spend.pending += add; // try again with the next batch
      }
    })()
  );
}
