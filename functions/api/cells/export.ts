/**
 * GET|POST /api/cells/export — the cells of a cell search as files: a zip of matrix.mtx.gz, features.tsv.gz, barcodes.tsv.gz and
 * obs.tsv.gz (10x layout; scanpy.read_10x_mtx, Seurat::Read10X), or with format=summary per-cell-type means of the given genes (JSON).
 * Same filter parameters as /api/cells, plus genes, max_cells (<= 10,000, default 2,000), modality (counts | spliced | unspliced) and
 * cursor (from the X-Export-Next link of the previous page). A download of more than LIMITS.downloadCells.signedOut cells
 * (`total_cells`) needs an account: 401 `sign_in_required`. X-Usage-Percent says how much of the month's allowance is used.
 * functions/_shared/cells/export.ts; docs/CELL-SEARCH.md, docs/USAGE-CAP.md.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { isSignedIn, resolveIdentity, signInRequired } from "../../_shared/identity";
import { LIMITS } from "../../_shared/product-limits";
import { withBrowserCookie } from "../../_shared/usage";
import { guarded } from "../../_shared/cells/reliability";
import { errorResponse } from "../../_shared/cells/http";
import { exportResponse, parseExportRequest } from "../../_shared/cells/export";

async function handle(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null): Promise<Response> {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  try {
    const er = parseExportRequest(new URL(request.url), body);
    const most = LIMITS.downloadCells.signedOut;
    if (!isSignedIn(id.identity) && (er.total ?? 0) > most) return signInRequired(`Sign in (free) to download more than ${most.toLocaleString("en-US")} cells at once.`);
    return withBrowserCookie(id.identity, await exportResponse(env, request, waitUntil, er, id.identity));
  } catch (e) {
    return withBrowserCookie(id.identity, errorResponse(e, "export"));
  }
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => handle(request, env, waitUntil, null));

export const onRequestPost: PagesFunction<AppEnv> = ({ request, env, waitUntil }) =>
  guarded(async () => handle(request, env, waitUntil, (await request.json().catch(() => ({}))) as Record<string, unknown>));

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
