/**
 * runJson behind the caps: reserve, call, settle. Every AI call in the Functions
 * goes through here; nothing else may call the model directly.
 *
 * A reading counts toward the caller's one monthly allowance at its token price
 * (usage.ts). The service-wide ceilings in spend.ts still hold over it. Only when
 * the ledger cannot be asked do the older limits per caller apply instead: the
 * monthly token cap in spend.ts and the daily counts in quota.ts.
 */
import { AiTimeout, runJson, type AiEnv, type RunJsonOptions } from "./ai";
import type { AppEnv } from "./env";
import type { Identity } from "./identity";
import { consume, quotaMessage, subjectKind, type Quota, type QuotaKind } from "./quota";
import { meter, SITE_COST_MICROS } from "./usage";
import {
  allowanceFor,
  allowanceMessage,
  costMicros,
  estimateMicros,
  priceFor,
  purgeExpired,
  releaseSpend,
  reserveSpend,
  settleSpend,
  type AllowanceSnapshot,
  type SpendEnv,
  type Usage,
} from "./spend";

export type MeteredResult =
  /** `quota`: today's count, when the older daily limits applied */
  | { ok: true; value: unknown; usage: Usage | null; quota?: Quota }
  | { ok: false; reason: "allowance" | "service_cap" | "anon_pool" | "unavailable"; message: string; quota?: Quota; snapshot?: AllowanceSnapshot };

const DEFAULT_MAX_TOKENS = 800;

export async function runMeteredJson(
  env: AiEnv & SpendEnv & Pick<AppEnv, "CIDX_INTERNAL_SECRET" | "AI_LIMIT_SEARCH_ANON" | "AI_LIMIT_SEARCH_USER" | "AI_LIMIT_EXPLAIN_ANON" | "AI_LIMIT_EXPLAIN_USER"> & { DB: D1Database },
  identity: Identity,
  opts: RunJsonOptions & { daily?: { kind: QuotaKind; what: string } },
  waitUntil?: (p: Promise<unknown>) => void
): Promise<MeteredResult> {
  const price = priceFor(env);
  const est = estimateMicros(price, opts.system.length + opts.user.length + JSON.stringify(opts.schema).length, opts.maxTokens ?? DEFAULT_MAX_TOKENS);
  const held = await meter(env, identity, { op: "reserve", micros: est });
  if (held.state === "used") {
    const { message, resets_at } = held.refusal;
    return { ok: false, reason: "allowance", message, quota: { kind: subjectKind(identity), used: 100, limit: 100, resets_at, exceeded: true } };
  }
  const ledger = held.state === "ok" && held.usage.percent !== null ? held.usage.id : undefined;
  const settleLedger = (micros: number) => {
    if (!ledger) return;
    const done = meter(env, identity, { op: "settle", id: ledger, reserved: est, micros });
    waitUntil?.(done);
  };
  let quota: Quota | undefined;
  if (!ledger && opts.daily) {
    quota = await consume(env.DB, env, identity, opts.daily.kind);
    if (quota.exceeded) return { ok: false, reason: "allowance", message: quotaMessage(env, quota, opts.daily.what), quota };
  }
  const got = await reserveSpend(env.DB, env, identity, est, Date.now(), { perCaller: !ledger });
  if (!got.ok) {
    settleLedger(0);
    const snapshot = got.reason === "allowance" ? await allowanceFor(env.DB, env, identity.subject).catch(() => undefined) : undefined;
    return { ok: false, reason: got.reason, message: allowanceMessage(got.reason, snapshot), ...(quota ? { quota: { ...quota, exceeded: true } } : {}), ...(snapshot ? { snapshot } : {}) };
  }
  if (waitUntil) waitUntil(purgeExpired(env.DB));

  // A call can run the model more than once (the provider step-down retries), and each run is billed:
  // add the runs up instead of keeping the last one.
  let usage: Usage | null = null;
  const addUsage = (u: Usage) => {
    usage = usage ? { inputTokens: usage.inputTokens + u.inputTokens, outputTokens: usage.outputTokens + u.outputTokens } : u;
  };
  // Settling also goes to waitUntil, so it still finishes if the request is cancelled after the provider answered.
  const settle = (u: Usage | null) => {
    settleLedger((u ? costMicros(price, u.inputTokens, u.outputTokens) : est) + SITE_COST_MICROS.model);
    const done = settleSpend(env.DB, env, got.reservation, u);
    waitUntil?.(done);
    return done;
  };
  try {
    const value = await runJson(env, { ...opts, onUsage: addUsage });
    await settle(usage);
    return { ok: true, value, usage, ...(quota ? { quota } : {}) };
  } catch (e) {
    // The prompt was sent either way: a timeout may still be billed for its input.
    if (e instanceof AiTimeout) {
      await settle(usage ?? { inputTokens: Math.ceil((opts.system.length + opts.user.length) / 3), outputTokens: 0 });
    } else if (usage) {
      await settle(usage);
    } else {
      settleLedger(0);
      await releaseSpend(env.DB, got.reservation);
    }
    throw e;
  }
}
