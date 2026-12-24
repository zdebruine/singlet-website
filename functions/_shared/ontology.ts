/**
 * The Singlet Cell Ontology draft pages (public/ontology/, generated in singlet-agents `ontology/tools/build_pages.py`).
 *
 * The pages are private while the ontology is a draft (owner, 2026-12-24, D-224 in singlet-agents): only the accounts in
 * ONTOLOGY_READERS (comma-separated account ids), else ANALYTICS_ADMINS, may read them. Everyone else gets a 404, the
 * same answer as for a page that does not exist. The files are static, so public/_routes.json must keep "/ontology" and
 * "/ontology/*" in `include`: without that Pages serves them straight from dist/ and skips this check.
 */
import { isAnalyticsAdmin } from "../api/admin/analytics";

export interface OntologyEnv {
  ONTOLOGY_READERS?: string;
  ANALYTICS_ADMINS?: string;
}

export function mayReadOntology(userId: string | undefined, env: OntologyEnv): boolean {
  return !!userId && isAnalyticsAdmin(userId, env.ONTOLOGY_READERS ?? env.ANALYTICS_ADMINS);
}

/** Headers for a draft page: never cached or indexed, and nothing on it may load or run. The pages use inline styles only. */
export const ONTOLOGY_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
