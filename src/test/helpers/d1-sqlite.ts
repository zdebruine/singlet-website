/**
 * A D1Database stand-in backed by node:sqlite, so tests run the real SQL
 * (upserts, WHERE-guarded conflicts, atomic counters) rather than a mock that
 * only repeats what the code under test already believes. Covers the subset of
 * the D1 API the Functions use: prepare/bind/run/first/all, batch, exec.
 * Tests that use it must run in the node environment:
 *   // @vitest-environment node
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * schema/035 (Research Alpha exclusions): every public query reads alpha_exclusions and alpha_withheld, so every test
 * database gets the two tables, empty, as production has them. The triggers need sample_qc and gse_meta, so they are
 * created only where a test schema has both.
 */
const ALPHA_SQL = readFileSync(fileURLToPath(new URL("../../../schema/035_alpha_exclusions.sql", import.meta.url)), "utf8");
/** schema/050: every count leaves out samples that repeat another sample's library. Its last statement needs gse_meta and is left out. */
const IDENTITY_SQL = readFileSync(fileURLToPath(new URL("../../../schema/050_sample_identity.sql", import.meta.url)), "utf8").split("-- year 0")[0];
const [ALPHA_TABLES, ALPHA_TRIGGERS] = ALPHA_SQL.split("-- @triggers");

function addAlphaSchema(raw: DatabaseSync): void {
  raw.exec(ALPHA_TABLES);
  raw.exec(IDENTITY_SQL);
  const has = (t: string) => !!raw.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t);
  if (has("sample_qc") && has("gse_meta")) raw.exec(ALPHA_TRIGGERS.replace(/^[^\n]*\n/, "")); // drop the rest of the marker line (CRLF-safe)
}

type Bind = string | number | bigint | null | Uint8Array;

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly values: Bind[] = []
  ) {}

  bind(...values: unknown[]): Statement {
    return new Statement(this.db, this.sql, values.map((v) => (v === undefined ? null : (v as Bind))));
  }

  async run() {
    const r = this.db.prepare(this.sql).run(...this.values);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async all<T = Record<string, unknown>>() {
    const results = this.db.prepare(this.sql).all(...this.values) as T[];
    return { success: true, results, meta: { changes: 0 } };
  }

  async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.values) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (col ? (row[col] ?? null) : row) as T | null;
  }
}

export interface TestD1 {
  prepare(sql: string): Statement;
  batch(stmts: Statement[]): Promise<unknown[]>;
  exec(sql: string): Promise<void>;
  raw: DatabaseSync;
}

export function createTestD1(schemaSql = ""): TestD1 & D1Database {
  const raw = new DatabaseSync(":memory:");
  if (schemaSql) raw.exec(schemaSql);
  addAlphaSchema(raw);
  const d1: TestD1 = {
    raw,
    prepare: (sql) => new Statement(raw, sql),
    async batch(stmts) {
      raw.exec("BEGIN");
      try {
        const out = [];
        // As D1 does, a statement that reads returns its rows (facet counts are read in one batch).
        for (const s of stmts) out.push(/^\s*(SELECT|WITH)\b/i.test(s.sql) ? await s.all() : await s.run());
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
    async exec(sql) {
      raw.exec(sql);
    },
  };
  return d1 as TestD1 & D1Database;
}
