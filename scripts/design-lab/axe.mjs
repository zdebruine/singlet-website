// Design lab: list every failing element axe-core finds on a page (WCAG 2 A/AA), desktop and phone.
//   node scripts/design-lab/axe.mjs http://localhost:8790/ [dark]
import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "http://localhost:8790/";
const scheme = process.argv[3] === "dark" ? "dark" : "light";
const axe = await (await fetch("https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js")).text();
const browser = await chromium.launch(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {});
for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  const context = await browser.newContext({ viewport, colorScheme: scheme, bypassCSP: true });
  // LAB_STORAGE='{"key":"value"}' puts entries in localStorage before the page loads (a returning visitor, kept groups).
  if (process.env.LAB_STORAGE) await context.addInitScript((entries) => Object.entries(entries).forEach(([k, v]) => localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v))), JSON.parse(process.env.LAB_STORAGE));
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  await page.addScriptTag({ content: axe });
  const out = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 150), why: (n.any[0]?.message ?? n.all[0]?.message ?? n.none[0]?.message ?? "").slice(0, 170) })) }));
  });
  // Tap targets under 24px, as the capture counts them.
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("a[href], button")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && (r.width < 24 || r.height < 24);
      })
      .map((el) => `${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)} ${(el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 40)}`)
  );
  console.log(`\n== ${name} (${scheme}): ${out.reduce((n, v) => n + v.nodes.length, 0)} failing elements, ${small.length} small targets`);
  for (const v of out) for (const n of v.nodes) console.log(`${v.id} [${v.impact}] ${n.target}\n    ${n.html}\n    ${n.why}`);
  console.log("small targets:", [...new Set(small)].join(" | "));
}
await browser.close();
