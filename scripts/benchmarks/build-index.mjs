/**
 * Rebuild public/data/benchmarks/index.json from the result files next to it (results contract 1.x).
 *   node scripts/benchmarks/build-index.mjs
 * The status roll-up is the same as docStatus() in src/lib/benchmarks.ts: only a final document whose gating
 * metrics all pass is "pass"; any failing gating metric is "fail"; anything else is "incomplete"; no file is "missing".
 * Owners and the capability order come from the previous index, so capabilities with no file stay listed.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = "public/data/benchmarks";
const prev = JSON.parse(readFileSync(join(DIR, "index.json"), "utf8"));
const owners = new Map(prev.capabilities.map((c) => [c.capability, c.owner]));
const order = prev.capabilities.map((c) => c.capability);

const files = readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
const docs = new Map();
const curationDocs = [];
for (const f of files) {
  const raw = readFileSync(join(DIR, f));
  const d = JSON.parse(raw.toString("utf8"));
  if (d.schema !== "singlet.benchmark.capability") continue;
  // curation-<axis>.json (scripts/benchmarks/build-curation.mjs) is summarised under `curation`, never counted with the pipeline capabilities
  if (d.kind === "curation") {
    curationDocs.push({ d, file: f, sha256: createHash("sha256").update(raw).digest("hex") });
    continue;
  }
  docs.set(d.capability, { d, file: f, sha256: createHash("sha256").update(raw).digest("hex") });
  if (!order.includes(d.capability)) order.push(d.capability);
}

const gating = (m) => m.rule?.type !== "informational";

const capabilities = order.map((capability) => {
  const hit = docs.get(capability);
  const owner = owners.get(capability) ?? hit?.d.owner ?? "unknown";
  if (!hit) return { capability, title: null, file: null, owner, status: "missing", n_metrics: 0, n_pass: 0, n_fail: 0, n_na: 0 };
  const { d, file, sha256 } = hit;
  const g = d.metrics.filter(gating);
  const n_pass = g.filter((m) => m.pass === "pass").length;
  const n_fail = g.filter((m) => m.pass === "fail").length;
  const status = n_fail > 0 ? "fail" : d.status === "final" && g.length > 0 && n_pass === g.length ? "pass" : "incomplete";
  const ids = new Set(d.metrics.map((m) => m.id));
  const unresolved = [...new Set(d.metrics.flatMap((m) => m.corroborated_by ?? []).filter((id) => !ids.has(id)))];
  return {
    capability,
    title: d.title,
    file,
    sha256,
    owner,
    doc_status: d.status,
    valid: true,
    generated_at: d.generated_at,
    conclusion: d.conclusion,
    n_caveats: (d.caveats ?? []).length,
    status,
    n_metrics: g.length,
    n_pass,
    n_fail,
    n_na: d.metrics.length - g.length,
    ...(unresolved.length ? { unresolved_corroboration: unresolved } : {}),
  };
});

const commits = new Map();
for (const { d } of docs.values()) commits.set(d.singlet.commit, d.singlet.version);
const n_pass = capabilities.filter((c) => c.status === "pass").length;
const latest = [...docs.values()].map(({ d }) => d.generated_at).sort().pop() ?? new Date().toISOString();

// Curation: measured / not yet measured per axis, and gates as "n of m passed" instead of one word (gap G42). A consistency check has no
// agreed pass mark, so an axis with checks and no gates counts as measured with 0 gates.
const curation = curationDocs
  .map(({ d, file, sha256 }) => {
    const g = d.metrics.filter(gating);
    return {
      axis: d.curation.axis,
      label: d.curation.label,
      file,
      sha256,
      state: d.curation.state,
      generated_at: d.generated_at,
      conclusion: d.conclusion,
      n_gates: g.length,
      n_gates_pass: g.filter((m) => m.pass === "pass").length,
    };
  })
  .sort((a, b) => a.axis.localeCompare(b.axis));

const index = {
  schema: "singlet.benchmark.index",
  schema_version: prev.schema_version ?? "1.1.0",
  generated_at: latest,
  singlet: [...commits].map(([commit, version]) => ({ commit, version })),
  overall: n_pass === capabilities.length ? "pass" : capabilities.some((c) => c.status === "fail") ? "fail" : "incomplete",
  n_capabilities: capabilities.length,
  n_pass,
  capabilities,
  curation: {
    n_axes: curation.length,
    n_measured: curation.filter((c) => c.state === "measured").length,
    n_not_yet_measured: curation.filter((c) => c.state !== "measured").length,
    n_gates: curation.reduce((a, c) => a + c.n_gates, 0),
    n_gates_pass: curation.reduce((a, c) => a + c.n_gates_pass, 0),
    axes: curation,
  },
};
writeFileSync(join(DIR, "index.json"), JSON.stringify(index, null, 1) + "\n");
console.log(`index.json: ${capabilities.length} capabilities, ${docs.size} with results, ${n_pass} passing`);
