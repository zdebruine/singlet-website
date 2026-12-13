/**
 * The workspace API (src/pages/Workspace.tsx). Free; signing in is needed only for model-routed chat beyond the anonymous allowance
 * and for connecting a machine.
 *
 *   POST /api/workspace/chat                 {message, groups[], results[]} -> a tool and checked params, help, or "unsupported" (logged)
 *   GET  /api/workspace/contrasts?q=&limit=   curated contrasts with at least two samples per arm
 *   GET  /api/workspace/contrasts/<GSE:id>    one contrast and the served samples of each arm
 *   POST /api/workspace/feedback             {vote: 1|-1, tool, template, spec, context?}; a thumbs-up also saves the spec as a template
 *   GET  /api/workspace/templates            the caller's saved plot templates
 *   POST /api/workspace/targets/pair         {label} -> a one-time pairing code for `singlet connect` (signed in)
 *   GET  /api/workspace/targets              the caller's connected machines with their environment reports (signed in)
 *   POST /api/workspace/targets/<t>/jobs     a job spec (tool, params, inputs) for one machine (signed in)
 *   GET  /api/workspace/targets/<t>/jobs/<j>?wait=&since=   job state (signed in)
 *   POST /api/workspace/targets/<t>/revoke   forget a machine (signed in)
 *
 * The relay knows one site credential (RELAY_TOKEN); which user owns which target is kept here, in `workspace_target`.
 */
import type { AppEnv } from "../../_shared/env";
import { isSignedIn, requireUser, resolveIdentity, type Identity } from "../../_shared/identity";
import { runMeteredJson } from "../../_shared/ai-metered";
import { aiConfigured } from "../../_shared/ai";
import { sampleServedSql, studyServedSql } from "../../_shared/withdrawals";
import { fromModel, ROUTE_SCHEMA, ROUTE_SYSTEM, routeByRules, routeUserPrompt, type Routed } from "../../_shared/workspace/route";
import { toolById } from "../../_shared/workspace/tools";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const fail = (status: number, error: string, message: string) => json({ error, message }, status);

async function body(request: Request): Promise<Record<string, unknown>> {
  const raw = (await request.json().catch(() => null)) as unknown;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

const userOf = (id: Identity): string | null => (isSignedIn(id) ? id.userId : null);
const strList = (v: unknown, n: number): string[] => (Array.isArray(v) ? v.map((x) => String(x).slice(0, 80)).slice(0, n) : []);

// ── chat ────────────────────────────────────────────────────────────────────

async function chat(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const who = await resolveIdentity(request, env, waitUntil);
  if (!who.ok) return who.response;
  const b = await body(request);
  const message = typeof b.message === "string" ? b.message.trim().slice(0, 1000) : "";
  const ctx = { groups: strList(b.groups, 6), results: strList(b.results, 20) };
  let routed: Routed | null = routeByRules(message, ctx);
  if (!routed) {
    if (!aiConfigured(env)) routed = { kind: "unsupported", message: "That request matches no tool in the workspace library. It is logged so the library can grow where people need it.", source: "rules" };
    else {
      try {
        const r = await runMeteredJson(env, who.identity, { system: ROUTE_SYSTEM, user: routeUserPrompt(message, ctx), schema: ROUTE_SCHEMA, maxTokens: 300, timeoutMs: 15000 }, waitUntil);
        if (!r.ok) return json({ kind: "limit", message: isSignedIn(who.identity) ? r.message : `${r.message} Signing in raises the allowance; requests the library recognises by name never use it.` });
        routed = fromModel(r.value, message);
      } catch {
        return json({ kind: "error", message: "The request could not be read just now. Try naming the analysis, for example “differential expression”." }, 503);
      }
    }
  }
  if (routed.kind === "unsupported") {
    waitUntil(
      env.DB.prepare(`INSERT INTO workspace_tool_request (subject, user_id, message, answer, source) VALUES (?, ?, ?, ?, ?)`)
        .bind(who.identity.subject, userOf(who.identity), message, routed.message, routed.source)
        .run()
        .catch(() => undefined)
    );
  }
  return json(routed);
}

// ── contrasts ───────────────────────────────────────────────────────────────

const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function contrasts(url: URL, env: AppEnv): Promise<Response> {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? 20) || 20));
  const where = [`c.n_test >= 2`, `c.n_reference >= 2`, `s.tier IN ('confirmed','candidate')`, studyServedSql("c.gse_id")];
  const binds: unknown[] = [];
  if (q) {
    where.push(`(c.test LIKE ? ESCAPE '\\' OR c.reference LIKE ? ESCAPE '\\' OR c.factor_type LIKE ? ESCAPE '\\' OR c.gse_id = ?)`);
    binds.push(like(q), like(q), like(q), q.toUpperCase());
  }
  const rs = await env.DB.prepare(
    `SELECT c.gse_id, c.contrast_id, c.factor_type, c.test, c.reference, c.grade, c.n_test, c.n_reference, c.replication_unit, g.title
       FROM design_contrast c JOIN design_study s ON s.gse_id = c.gse_id LEFT JOIN gse g ON g.id = c.gse_id
      WHERE ${where.join(" AND ")} ORDER BY c.grade, (c.n_test + c.n_reference) DESC, c.gse_id LIMIT ${limit}`
  )
    .bind(...binds)
    .all<Record<string, unknown>>();
  return json({
    contrasts: (rs.results ?? []).map((r) => ({
      id: `${r.gse_id}:${r.contrast_id}`,
      study: r.gse_id,
      title: r.title ?? null,
      factor_type: r.factor_type,
      test: r.test,
      reference: r.reference,
      grade: r.grade,
      n_test: r.n_test,
      n_reference: r.n_reference,
      replication_unit: r.replication_unit,
    })),
  });
}

async function contrast(id: string, env: AppEnv): Promise<Response> {
  const cut = id.indexOf(":");
  const study = cut > 0 ? id.slice(0, cut).toUpperCase() : "";
  const cid = cut > 0 ? id.slice(cut + 1) : "";
  if (!/^GSE\d+$/.test(study) || !cid) return fail(400, "bad_id", "A contrast id looks like GSE135893:GSE135893.c1.");
  const c = await env.DB.prepare(`SELECT c.* FROM design_contrast c WHERE c.gse_id = ? AND c.contrast_id = ? AND ${studyServedSql("c.gse_id")}`)
    .bind(study, cid)
    .first<Record<string, unknown>>();
  if (!c) return fail(404, "not_found", `No contrast ${id}.`);
  const arm = async (level: unknown): Promise<string[]> => {
    if (level == null) return [];
    const rs = await env.DB.prepare(
      `SELECT DISTINCT u.gsm_id FROM design_unit_level ul
         JOIN design_unit u ON u.gse_id = ul.gse_id AND u.unit_id = ul.unit_id
         JOIN design_level l ON l.gse_id = ul.gse_id AND l.factor_id = ul.factor_id AND l.level_id = ul.level_id
         JOIN s1_sample s ON s.gsm_id = u.gsm_id
        WHERE ul.gse_id = ? AND ul.factor_id = ? AND (l.level_id = ? OR l.label = ? OR l.standard = ?) AND ${sampleServedSql("u.gsm_id")}
        ORDER BY u.gsm_id LIMIT 200`
    )
      .bind(study, c.factor_id, String(level), String(level), String(level))
      .all<{ gsm_id: string }>();
    return (rs.results ?? []).map((r) => r.gsm_id).filter(Boolean);
  };
  const [test, reference] = await Promise.all([arm(c.test), arm(c.reference)]);
  return json({
    id: `${study}:${cid}`,
    study,
    factor_type: c.factor_type,
    test: c.test,
    reference: c.reference,
    grade: c.grade,
    replication_unit: c.replication_unit,
    confounds: c.confounds ? String(c.confounds).split(",").filter(Boolean) : [],
    test_samples: test,
    reference_samples: reference,
  });
}

// ── feedback and templates ──────────────────────────────────────────────────

async function feedback(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const who = await resolveIdentity(request, env, waitUntil);
  if (!who.ok) return who.response;
  const b = await body(request);
  const vote = b.vote === 1 || b.vote === -1 ? b.vote : null;
  const tool = typeof b.tool === "string" && toolById(b.tool) ? b.tool : null;
  const template = typeof b.template === "string" ? b.template.slice(0, 40) : "";
  const spec = JSON.stringify(b.spec ?? null);
  if (!vote || !tool || !template || spec.length > 20000) return fail(400, "bad_feedback", "Send vote (1 or -1), tool, template and spec.");
  const context = JSON.stringify(b.context ?? null).slice(0, 4000);
  const subject = who.identity.subject;
  const user = userOf(who.identity);
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM workspace_plot_feedback WHERE subject = ? AND created_at > datetime('now', '-1 hour')`).bind(subject).first<{ n: number }>();
  if ((recent?.n ?? 0) >= 60) return fail(429, "rate_limited", "That is many votes in an hour; try again later.");
  const stmts = [env.DB.prepare(`INSERT INTO workspace_plot_feedback (subject, user_id, vote, tool, template, spec, context) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(subject, user, vote, tool, template, spec, context)];
  let saved: string | null = null;
  if (vote === 1) {
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${subject}|${template}|${spec}`));
    saved = `tpl_${[...new Uint8Array(h).slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
    const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : template;
    stmts.push(env.DB.prepare(`INSERT INTO workspace_template (id, subject, user_id, template, name, spec) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(saved, subject, user, template, name, spec));
  }
  await env.DB.batch(stmts);
  return json({ ok: true, template_id: saved });
}

async function templates(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const who = await resolveIdentity(request, env, waitUntil);
  if (!who.ok) return who.response;
  const rs = await env.DB.prepare(`SELECT id, created_at, template, name, spec FROM workspace_template WHERE subject = ? ORDER BY created_at DESC LIMIT 50`).bind(who.identity.subject).all<Record<string, unknown>>();
  return json({ templates: (rs.results ?? []).map((r) => ({ ...r, spec: JSON.parse(String(r.spec)) })) });
}

// ── connected machines (relay) ──────────────────────────────────────────────

async function relay(env: AppEnv, path: string, init: RequestInit = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${env.RELAY_URL!.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.RELAY_TOKEN}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const b = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: b };
}

const TARGET_RE = /^t_[0-9a-z]{16}$/;
const JOB_RE = /^j_[0-9a-z]{8,40}$/;

async function targets(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, parts: string[]): Promise<Response> {
  if (!env.RELAY_URL || !env.RELAY_TOKEN) return fail(503, "relay_unavailable", "Connecting machines is not set up on this deployment.");
  const who = await requireUser(request, env, waitUntil, "Sign in to connect a machine.");
  if (!who.ok) return who.response;
  const userId = who.identity.userId;
  const owned = async (t: string) =>
    TARGET_RE.test(t) && !!(await env.DB.prepare(`SELECT 1 AS x FROM workspace_target WHERE target_id = ? AND user_id = ? AND revoked_at IS NULL`).bind(t, userId).first());

  if (parts.length === 1 && parts[0] === "pair" && request.method === "POST") {
    const b = await body(request);
    const label = typeof b.label === "string" ? b.label.replace(/[^\w .@-]/g, "").slice(0, 64) : "";
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM workspace_target WHERE user_id = ? AND revoked_at IS NULL`).bind(userId).first<{ n: number }>();
    if ((n?.n ?? 0) >= 8) return fail(429, "too_many_targets", "Eight machines are connected; forget one first.");
    const r = await relay(env, "/v1/pairings", { method: "POST", body: JSON.stringify({ label: label || "my machine" }) });
    if (r.status !== 201) return json({ error: r.body.error ?? "relay_error", message: "The relay did not issue a code; try again in a minute." }, r.status === 429 ? 429 : 502);
    await env.DB.prepare(`INSERT INTO workspace_target (target_id, user_id, label) VALUES (?, ?, ?)`).bind(r.body.target, userId, String(r.body.label ?? label)).run();
    return json({ code: r.body.code, target: r.body.target, label: r.body.label, expires_in_s: r.body.expires_in_s, relay: env.RELAY_URL }, 201);
  }
  if (parts.length === 0 && request.method === "GET") {
    const rs = await env.DB.prepare(`SELECT target_id, label, created_at FROM workspace_target WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 8`).bind(userId).all<{ target_id: string; label: string; created_at: string }>();
    const list = await Promise.all(
      (rs.results ?? []).map(async (t) => {
        const r = await relay(env, `/v1/targets/${t.target_id}`);
        return { target: t.target_id, label: t.label, created_at: t.created_at, ...(r.status === 200 ? r.body : { error: r.body.error ?? "unknown" }) };
      })
    );
    return json({ targets: list });
  }
  const t = parts[0] ?? "";
  if (!(await owned(t))) return fail(404, "unknown_target", "No such machine on this account.");
  if (parts.length === 1 && request.method === "GET") {
    const r = await relay(env, `/v1/targets/${t}`);
    return json(r.body, r.status);
  }
  if (parts[1] === "jobs" && parts.length === 2 && request.method === "POST") {
    const b = await body(request);
    const tool = typeof b.tool === "string" ? toolById(b.tool) : undefined;
    if (!tool || !tool.entry.targets.includes("connected")) return fail(400, "unknown_tool", "Jobs name a library tool that runs on a connected machine.");
    // Only the job-spec fields cross: never code or shell.
    const spec = { tool: tool.id, tool_version: tool.version, params: b.params ?? {}, inputs: b.inputs ?? {}, data_release: "current", resources: { hint: "auto" } };
    const r = await relay(env, `/v1/targets/${t}/jobs`, { method: "POST", body: JSON.stringify(spec) });
    return json(r.body, r.status);
  }
  if (parts[1] === "jobs" && parts.length === 3 && JOB_RE.test(parts[2]) && request.method === "GET") {
    const u = new URL(request.url);
    const wait = Math.min(25, Number(u.searchParams.get("wait") ?? 0) || 0);
    const since = Number(u.searchParams.get("since") ?? 0) || 0;
    const r = await relay(env, `/v1/targets/${t}/jobs/${parts[2]}?wait=${wait}&since=${since}`);
    return json(r.body, r.status);
  }
  if (parts[1] === "revoke" && parts.length === 2 && request.method === "POST") {
    const r = await relay(env, `/v1/targets/${t}/revoke`, { method: "POST" });
    await env.DB.prepare(`UPDATE workspace_target SET revoked_at = datetime('now') WHERE target_id = ? AND revoked_at IS NULL`).bind(t).run();
    return json({ ok: true, relay: r.status });
  }
  return fail(404, "not_found", "No such workspace route.");
}

export const onRequest: PagesFunction<AppEnv> = async ({ request, env, waitUntil, params }) => {
  const parts = (Array.isArray(params.path) ? params.path : params.path ? [params.path] : []).map(String);
  const url = new URL(request.url);
  try {
    const [head, ...rest] = parts;
    if (head === "chat" && request.method === "POST") return await chat(request, env, waitUntil);
    if (head === "contrasts" && request.method === "GET") return rest.length ? await contrast(decodeURIComponent(rest.join("/")), env) : await contrasts(url, env);
    if (head === "feedback" && request.method === "POST") return await feedback(request, env, waitUntil);
    if (head === "templates" && request.method === "GET") return await templates(request, env, waitUntil);
    if (head === "targets") return await targets(request, env, waitUntil, rest);
    return fail(404, "not_found", "No such workspace route.");
  } catch (e) {
    return fail(500, "workspace_error", e instanceof Error ? e.message.slice(0, 200) : "Unexpected error.");
  }
};
