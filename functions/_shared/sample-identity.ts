/**
 * One physical library is counted once (schema/050). GEO sometimes holds one library as several samples: its lanes or runs filed
 * separately, or the same reads deposited in two series. Every such sample stays on its study's page with a link to the others; counts,
 * cell search and contrasts use the one sample named in `duplicate_of`.
 */
import { sampleServedSql } from "./withdrawals";

/** Another sample that holds the same library, and whether it is the one that is counted. */
export interface SameLibrary {
  gsm_id: string;
  gse_id: string;
  counted: boolean;
}

interface IdentityRow {
  gsm_id: string;
  duplicate_of: string;
  gse_id: string;
}

/** For each sample of a study whose library other served samples also hold: those samples, the counted one first. */
export async function sameLibraryInStudy(db: D1Database, gse: string): Promise<Map<string, SameLibrary[]>> {
  const rs = await db
    .prepare(
      `WITH lib AS (
         SELECT DISTINCT si.duplicate_of AS id FROM sample_identity si
          WHERE si.duplicate_of IS NOT NULL
            AND (si.gsm_id IN (SELECT gsm_id FROM gsm WHERE gse_id = ?1) OR si.duplicate_of IN (SELECT gsm_id FROM gsm WHERE gse_id = ?1)))
       SELECT m.gsm_id, m.duplicate_of, g.gse_id
         FROM (SELECT gsm_id, duplicate_of FROM sample_identity WHERE duplicate_of IN (SELECT id FROM lib)
               UNION ALL SELECT id, id FROM lib) m
         JOIN gsm g ON g.gsm_id = m.gsm_id
        WHERE ${sampleServedSql("m.gsm_id")}
        ORDER BY m.duplicate_of, m.gsm_id`
    )
    .bind(gse)
    .all<IdentityRow>();
  const libraries = new Map<string, IdentityRow[]>();
  for (const r of rs.results ?? []) libraries.set(r.duplicate_of, [...(libraries.get(r.duplicate_of) ?? []), r]);
  const out = new Map<string, SameLibrary[]>();
  for (const [primary, rows] of libraries) {
    for (const r of rows) {
      if (r.gse_id !== gse) continue;
      const others = rows
        .filter((o) => o.gsm_id !== r.gsm_id)
        .map((o) => ({ gsm_id: o.gsm_id, gse_id: o.gse_id, counted: o.gsm_id === primary }))
        .sort((a, b) => Number(b.counted) - Number(a.counted) || a.gsm_id.localeCompare(b.gsm_id));
      if (others.length) out.set(r.gsm_id, others);
    }
  }
  return out;
}
