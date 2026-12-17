/**
 * GET|POST /api/cells/contrast — a natural contrast between two groups of cells, each any cell-search filter
 * (functions/_shared/cells/contrast.ts). The website's comparison panel, the MCP tool build_contrast and the Python and R clients call it.
 *
 *   a=<filter JSON>   group A (required), the same `where` as /api/cells: any field of /api/cells/fields, curated designs included
 *   b=<filter JSON>   group B; left out, the control of A is suggested (healthy donors, control rows, the reference side of a curated contrast)
 *   scope=any|within|between   within lists only studies that hold both groups
 *   names=A,B  limit=50  include_low_qc=1
 *
 *   recurring=1  instead of two groups: the curated contrasts that more than one study makes, with how many studies and cells each has
 *                (hold=organism,tissue_general,... the covariates held fixed; min_studies=2  limit=50  offset=0  key=<a group's key> for the
 *                differences between its test and reference cells)
 *
 * Answers: each group's cells, samples and studies; the studies that hold both (with filters that restrict both groups to them) and those
 * that hold one; a suggested and a matched control; the curated contrasts the studies hold; and what else differs between the groups.
 * GETs are edge-cached for five minutes, keyed by facts_epoch.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { resolveIdentity, type Identity } from "../../_shared/identity";
import { cachedJson, CELLS_CACHE_TTL, errorResponse, json, loadInputs, refuseApiCaller } from "../../_shared/cells/http";
import { contrastAnswer } from "../../_shared/cells/contrast-question";
import { parseContrastRequest, parseRecurringRequest, recurringContrasts, type ContrastRequest, type RecurringRequest } from "../../_shared/cells/contrast";
import { canonicalWhere, QueryError } from "../../_shared/cells/query";
import { factsEpoch } from "../../_shared/cells/sample-facts";

async function handle(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null): Promise<Response> {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  const { identity } = id;
  const url = new URL(request.url);
  const flag = body && "recurring" in body ? body.recurring : url.searchParams.get("recurring");
  if (flag === true || flag === "1" || flag === "true") return recurring(request, env, waitUntil, body, identity);
  let req: ContrastRequest;
  try {
    req = parseContrastRequest(url, body);
  } catch (e) {
    return errorResponse(e, "contrast-parse");
  }
  const run = async () => {
    const refusal = await refuseApiCaller(env, request, identity);
    if (refusal) return refusal;
    try {
      const inputs = await loadInputs(env, waitUntil);
      return json(200, { ...contrastAnswer(req, inputs.idx, inputs.facts), basis: { index_version: inputs.idx.version, facts_built_at: inputs.facts.built_at } });
    } catch (e) {
      return errorResponse(e, "contrast");
    }
  };
  const key = new URLSearchParams({ a: canonicalWhere(req.a), b: canonicalWhere(req.b), s: req.scope, l: String(req.limit), low: req.include_low_qc ? "1" : "0", n: (req.names ?? []).join(","), q: req.question ?? "", bal: (req.balance ?? []).join(","), e: await factsEpoch(env.DB) }).toString();
  return cachedJson(request, waitUntil, run, { ttl: CELLS_CACHE_TTL, key });
}

/** The contrasts that recur across studies: a read over the same in-memory index and facts, cached like a contrast. */
async function recurring(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null, identity: Identity): Promise<Response> {
  let req: RecurringRequest;
  try {
    req = parseRecurringRequest(new URL(request.url), body);
  } catch (e) {
    return errorResponse(e, "contrast-parse");
  }
  const run = async () => {
    const refusal = await refuseApiCaller(env, request, identity);
    if (refusal) return refusal;
    try {
      const inputs = await loadInputs(env, waitUntil);
      return json(200, { ...recurringContrasts(req, inputs.idx, inputs.facts), basis: { index_version: inputs.idx.version, facts_built_at: inputs.facts.built_at } });
    } catch (e) {
      return errorResponse(e, "contrast");
    }
  };
  const key = new URLSearchParams({ r: "1", m: String(req.min_studies), h: req.hold.join(","), l: String(req.limit), o: String(req.offset), k: req.key ?? "", low: req.include_low_qc ? "1" : "0", e: await factsEpoch(env.DB) }).toString();
  return cachedJson(request, waitUntil, run, { ttl: CELLS_CACHE_TTL, key });
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => handle(request, env, waitUntil, null);

export const onRequestPost: PagesFunction<AppEnv> = async ({ request, env, waitUntil }) => {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(new QueryError("The body is not JSON."), "contrast-parse");
  }
  return handle(request, env, waitUntil, body);
};

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
