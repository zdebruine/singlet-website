/**
 * Whether a shipped sample's annotations have landed in the catalog yet.
 *
 * Counts, QC and the per-cell labels inside the .s1 object are public as soon as a sample ships. Two catalog layers follow later,
 * from daily jobs on the cluster: the label facts behind search and filters (sample_cell_summary, built with the atlas cell index)
 * and the sample facts read from GEO (tissue type, cell line, disease and donor status; annotate_meta_ledger). Until they land, a
 * sample reads "pending"; once a sample has waited longer than PENDING_HOURS it reads "unavailable" (the daily job skipped or failed
 * on it, or the labeller had no model or ran out of budget), so a user is never told to wait for something that will not come.
 */
export type AnnotationState = "ready" | "pending" | "unavailable";

export interface SampleAnnotation {
  labels: AnnotationState;
  sample_facts: AnnotationState;
  shipped_at: string | null;
}

export interface StudyAnnotation {
  labels: Record<AnnotationState, number>;
  sample_facts: Record<AnnotationState, number>;
  by_sample: Record<string, SampleAnnotation>;
  note: string | null;
}

/** A daily job runs once a day; a sample still without a layer after this long will not get it on its own. */
export const PENDING_HOURS = 30;

export function stateOf(present: boolean, shippedAt: string | null, now = Date.now()): AnnotationState {
  if (present) return "ready";
  const t = shippedAt ? Date.parse(shippedAt) : NaN;
  return Number.isFinite(t) && now - t < PENDING_HOURS * 3600_000 ? "pending" : "unavailable";
}

async function present(db: D1Database, sql: string, ids: string[]): Promise<Set<string>> {
  try {
    const rs = await db.prepare(sql.replace("(?)", `(${ids.map(() => "?").join(",")})`)).bind(...ids).all<{ gsm_id: string }>();
    return new Set((rs.results ?? []).map((r) => r.gsm_id));
  } catch {
    return new Set(); // a table not created yet reads as "nothing landed"
  }
}

/** The annotation state of every shipped sample of a study (from s1_sample), or null when the study has none. */
export async function studyAnnotation(db: D1Database, gse: string, now = Date.now()): Promise<StudyAnnotation | null> {
  let rows: { gsm_id: string; shipped_at: string | null }[];
  try {
    const rs = await db.prepare(`SELECT gsm_id, MIN(updated_at) AS shipped_at FROM s1_sample WHERE gse_id = ? GROUP BY gsm_id`).bind(gse).all<{ gsm_id: string; shipped_at: string | null }>();
    rows = rs.results ?? [];
  } catch {
    return null;
  }
  if (!rows.length) return null;
  const ids = rows.map((r) => r.gsm_id);
  const labelled = new Set<string>();
  const facts = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    for (const g of await present(db, `SELECT DISTINCT gsm_id FROM sample_cell_summary WHERE gsm_id IN (?)`, part)) labelled.add(g);
    for (const g of await present(db, `SELECT DISTINCT gsm_id FROM annotate_meta_ledger WHERE gsm_id IN (?)`, part)) facts.add(g);
  }
  const zero = (): Record<AnnotationState, number> => ({ ready: 0, pending: 0, unavailable: 0 });
  const out: StudyAnnotation = { labels: zero(), sample_facts: zero(), by_sample: {}, note: null };
  for (const r of rows) {
    const a: SampleAnnotation = { labels: stateOf(labelled.has(r.gsm_id), r.shipped_at, now), sample_facts: stateOf(facts.has(r.gsm_id), r.shipped_at, now), shipped_at: r.shipped_at };
    out.by_sample[r.gsm_id] = a;
    out.labels[a.labels]++;
    out.sample_facts[a.sample_facts]++;
  }
  out.note = annotationNote(out);
  return out;
}

/** One sentence for a page or a tool answer, or null when every layer has landed. */
export function annotationNote(a: Pick<StudyAnnotation, "labels" | "sample_facts">): string | null {
  const parts: string[] = [];
  if (a.labels.pending) parts.push(`cell type, sex and ancestry labels of ${a.labels.pending} sample${a.labels.pending === 1 ? "" : "s"} are being added to search (within a day of processing)`);
  if (a.sample_facts.pending) parts.push(`sample facts from GEO for ${a.sample_facts.pending} sample${a.sample_facts.pending === 1 ? "" : "s"} are pending`);
  if (a.labels.unavailable) parts.push(`${a.labels.unavailable} sample${a.labels.unavailable === 1 ? " has" : "s have"} no searchable labels`);
  if (!parts.length) return null;
  const s = parts.join("; ");
  return s.charAt(0).toUpperCase() + s.slice(1) + ".";
}
