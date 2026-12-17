import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { collectionsByDoi, fillPublications, parsePapers } from "../../functions/_shared/cells/publications";

const SUMMARY = {
  result: {
    "1": { title: "A paper.", source: "Nat Immunol", pubdate: "2021 Mar 4", articleids: [{ idtype: "doi", value: "10.1/ABC" }] },
    "2": { title: "No doi", source: "Cell", pubdate: "2020" },
    "3": { error: "cannot get document summary" },
  },
};

it("reads PubMed's answer and CELLxGENE's list", () => {
  expect(parsePapers(SUMMARY, ["1", "2", "3"])).toEqual([
    { pmid: "1", title: "A paper", doi: "10.1/abc", journal: "Nat Immunol", year: 2021 },
    { pmid: "2", title: "No doi", doi: null, journal: "Cell", year: 2020 },
  ]);
  expect(collectionsByDoi([{ doi: "https://doi.org/10.1/aBc", collection_id: "x" }, { collection_id: "y" }])).toEqual(new Map([["10.1/abc", "x"]]));
});

it("fills each paper once, then writes nothing", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE gse (id TEXT PRIMARY KEY);
    CREATE TABLE publications (pmid TEXT PRIMARY KEY, title TEXT, doi TEXT, abstract TEXT, year INTEGER, journal TEXT);
    CREATE TABLE gse_publication (gse_id TEXT NOT NULL, pmid TEXT NOT NULL, PRIMARY KEY (gse_id, pmid));
    CREATE TABLE gse_authors (gse_id TEXT PRIMARY KEY, pmid TEXT);
    ${readFileSync("schema/049_study_also_in.sql", "utf8")}
    INSERT INTO gse VALUES ('GSE1'), ('GSE2'), ('GSE3');
    INSERT INTO publications (pmid) VALUES ('1'), ('3');
    INSERT INTO gse_publication VALUES ('GSE1', '1'), ('GSE3', '3');
    INSERT INTO gse_authors VALUES ('GSE1', '1'), ('GSE2', '2');`);
  const stmt = (q: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(q, a),
    all: async () => ({ results: sql.prepare(q).all(...(args as never[])) }),
    run: () => sql.prepare(q).run(...(args as never[])),
  });
  const db = { prepare: (q: string) => stmt(q), batch: async (xs: { run: () => unknown }[]) => xs.map((x) => x.run()) } as unknown as D1Database;
  let asked = 0;
  const fetcher = (async (u: string) => {
    asked++;
    return Response.json(u.includes("cellxgene") ? [{ doi: "10.1/abc", collection_id: "c1" }] : SUMMARY);
  }) as unknown as typeof fetch;
  expect(await fillPublications(db, 200, fetcher)).toEqual({ written: 3, left: 0 });
  expect(sql.prepare("SELECT pmid, journal FROM publications ORDER BY pmid").all().map((r) => ({ ...r }))).toEqual([
    { pmid: "1", journal: "Nat Immunol" },
    { pmid: "2", journal: "Cell" },
    { pmid: "3", journal: "" },
  ]);
  expect(sql.prepare("SELECT * FROM study_also_in").all().map((r) => ({ ...r }))).toEqual([{ gse_id: "GSE1", atlas: "CELLxGENE", atlas_id: "c1" }]);
  const before = asked;
  expect(await fillPublications(db, 200, fetcher)).toEqual({ written: 0, left: 0 });
  expect(asked).toBe(before);
});
