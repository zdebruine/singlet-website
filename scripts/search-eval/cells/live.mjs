// Asks a deployment every question of questions.json with the vocabulary only (ai=0: no model, nothing charged), one request
// every 6.5 s (under the 10-a-minute cap for loops that call Cloudflare). Writes what each answer read, for comparison with the
// offline reading (run.ts). Usage: node scripts/search-eval/cells/live.mjs <base-url> <out.json> [extra query params]
import { readFileSync, writeFileSync } from "node:fs";
const [base, out, extra = ""] = process.argv.slice(2);
const qs = JSON.parse(readFileSync(new URL("./questions.json", import.meta.url), "utf8")).questions;
const res = [];
for (const x of qs) {
  const p = new URLSearchParams({ q: x.q, ai: "0", limit: "1" });
  for (const [k, v] of new URLSearchParams(extra)) p.set(k, v);
  let body = null;
  let status = 0;
  try {
    const r = await fetch(`${base.replace(/\/$/, "")}/api/cells?${p}`, { signal: AbortSignal.timeout(45000) });
    status = r.status;
    body = await r.json();
  } catch (e) {
    body = { error: String(e) };
  }
  res.push({ id: x.id, status, where: body?.query?.where ?? null, question: body?.question ?? null, cells: body?.totals?.cells ?? null, samples: body?.totals?.samples ?? null, error: body?.error ?? null, message: body?.message ?? null });
  writeFileSync(out, JSON.stringify(res, null, 1));
  await new Promise((r) => setTimeout(r, 6500));
}
console.log(`asked ${res.length}`);
