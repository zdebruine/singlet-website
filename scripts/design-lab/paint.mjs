// Design lab: what delays the first paint? Loads a page a few times with a cold browser cache and prints paint
// times, when each render-critical file finished, and main-thread long tasks before the first paint.
//   node scripts/design-lab/paint.mjs https://design-landing-lab.singlet-4gc.pages.dev/ [runs]
import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "http://localhost:8791/";
const runs = Number(process.argv[3] ?? 3);
const browser = await chromium.launch(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {});
for (let i = 0; i < runs; i++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    window.__long = [];
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: "longtask", buffered: true });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__lcp = [Math.round(e.startTime), e.element?.tagName, (e.element?.innerText || e.url || "").slice(0, 40)]))).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
  });
  const page = await ctx.newPage();
  // WARM=1: first open a small file of the same origin, so the measured load does not include starting a browser
  // process for the origin or opening the connection.
  if (process.env.WARM) await page.goto(new URL("/robots.txt", url).href, { waitUntil: "load" }).catch(() => {});
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const res = performance.getEntriesByType("resource").map((e) => [e.name.split("/").pop().slice(0, 34), e.initiatorType, Math.round(e.startTime), Math.round(e.responseEnd), Math.round((e.transferSize || 0) / 1024)]);
    const paint = Object.fromEntries(performance.getEntriesByType("paint").map((p) => [p.name, Math.round(p.startTime)]));
    return { ttfb: Math.round(nav.responseStart), htmlEnd: Math.round(nav.responseEnd), dcl: Math.round(nav.domContentLoadedEventEnd), paint, lcp: window.__lcp, long: window.__long, res: res.filter((x) => /css|js|woff/.test(x[0])).slice(0, 12) };
  });
  console.log(`run ${i + 1}: ttfb ${r.ttfb}  html ${r.htmlEnd}  first-paint ${r.paint["first-paint"]}  fcp ${r.paint["first-contentful-paint"]}  lcp ${JSON.stringify(r.lcp)}  dcl ${r.dcl}  long tasks [start,ms] ${JSON.stringify(r.long)}`);
  for (const x of r.res) console.log(`    ${x[0].padEnd(36)} ${x[1].padEnd(7)} start ${String(x[2]).padStart(5)}  end ${String(x[3]).padStart(5)}  ${x[4]} KB`);
  await ctx.close();
}
await browser.close();
