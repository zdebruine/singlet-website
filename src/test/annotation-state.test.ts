// Whether label facts and GEO sample facts have landed for a shipped sample (functions/_shared/annotation-state.ts).
import { describe, expect, it } from "vitest";
import { annotationNote, PENDING_HOURS, stateOf, studyAnnotation } from "../../functions/_shared/annotation-state";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString().replace(/\.\d+Z$/, "Z");

/** A D1 stand-in that answers the three queries studyAnnotation makes. */
function fakeDb(samples: [string, string][], labelled: string[], facts: string[] | null) {
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async all() {
              if (sql.includes("FROM s1_sample")) return { results: samples.map(([gsm_id, shipped_at]) => ({ gsm_id, shipped_at })) };
              if (sql.includes("sample_cell_summary")) return { results: labelled.filter((g) => args.includes(g)).map((gsm_id) => ({ gsm_id })) };
              if (facts === null) throw new Error("no such table: annotate_meta_ledger");
              return { results: facts.filter((g) => args.includes(g)).map((gsm_id) => ({ gsm_id })) };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

describe("annotation state", () => {
  it("is ready when present, pending inside the window, unavailable after it", () => {
    expect(stateOf(true, ago(100), NOW)).toBe("ready");
    expect(stateOf(false, ago(2), NOW)).toBe("pending");
    expect(stateOf(false, ago(PENDING_HOURS + 1), NOW)).toBe("unavailable");
    expect(stateOf(false, null, NOW)).toBe("unavailable");
  });

  it("counts a study and words the note", async () => {
    const db = fakeDb([["GSM1", ago(1)], ["GSM2", ago(50)], ["GSM3", ago(50)]], ["GSM3"], ["GSM2", "GSM3"]);
    const a = await studyAnnotation(db, "GSE1", NOW);
    expect(a?.labels).toEqual({ ready: 1, pending: 1, unavailable: 1 });
    expect(a?.sample_facts).toEqual({ ready: 2, pending: 1, unavailable: 0 });
    expect(a?.by_sample.GSM1).toMatchObject({ labels: "pending", sample_facts: "pending" });
    expect(a?.note).toMatch(/^Cell type, sex and ancestry labels of 1 sample/);
    expect(a?.note).toContain("1 sample has no searchable labels");
  });

  it("reads a missing table as nothing landed, and no shipped sample as no answer", async () => {
    const a = await studyAnnotation(fakeDb([["GSM1", ago(1)]], ["GSM1"], null), "GSE1", NOW);
    expect(a?.labels.ready).toBe(1);
    expect(a?.sample_facts.pending).toBe(1);
    expect(await studyAnnotation(fakeDb([], [], []), "GSE1", NOW)).toBeNull();
  });

  it("has no note when everything landed", () => {
    expect(annotationNote({ labels: { ready: 3, pending: 0, unavailable: 0 }, sample_facts: { ready: 3, pending: 0, unavailable: 0 } })).toBeNull();
  });
});
