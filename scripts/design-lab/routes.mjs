// Design lab: check that every kind of route draws the right page, with no flash of another page and no errors.
//   node scripts/design-lab/routes.mjs http://localhost:8791
// For each path: the raw HTML's prerender mark, whether the wrong page was ever visible before the app took over
// (sampled every animation frame), the final h1 and title, and console errors.
import { chromium } from "@playwright/test";

const base = (process.argv[2] ?? "http://localhost:8791").replace(/\/$/, "");
const PATHS = [
  ["/", /What cells do you need/],
  ["/about", /Every study, reprocessed/],
  ["/docs", /./],
  ["/search?q=T%20cells%20in%20human%20blood", /Ask for cells/],
  ["/browse", /./],
  ["/study/GSE292829", /./],
  ["/no-such-page", /./],
  ["/#access", /What cells do you need/],
];
const browser = await chromium.launch(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {});
let bad = 0;
for (const [p, want] of PATHS) {
  const raw = await (await fetch(base + p.split("#")[0])).text();
  const mark = raw.match(/data-prerendered="([^"]*)"/)?.[1] ?? "(shell)";
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 140)));
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 140)));
  // Before any page script: record every frame in which the home page's h1 is visible on a path that is not home.
  await page.addInitScript(() => {
    window.__flash = 0;
    const tick = () => {
      const h = document.querySelector("#root[data-prerendered] h1");
      const path = location.pathname.replace(/\/+$/, "") || "/";
      const pre = document.querySelector("#root")?.getAttribute("data-prerendered");
      if (h && pre && pre !== path && h.getBoundingClientRect().height > 0 && getComputedStyle(document.getElementById("root")).display !== "none") window.__flash += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(base + p, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const out = await page.evaluate(() => ({ h1: document.querySelector("h1")?.innerText?.replace(/\s+/g, " ").slice(0, 60) ?? null, title: document.title.slice(0, 60), flash: window.__flash, shell: document.documentElement.hasAttribute("data-shell"), words: document.body.innerText.split(/\s+/).length }));
  const ok = !errors.length && out.flash === 0 && !out.shell && out.words > 20 && want.test(out.h1 ?? "x");
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${p.padEnd(20)} html=${mark.padEnd(8)} h1=${JSON.stringify(out.h1)} title=${JSON.stringify(out.title)} wrong-page-frames=${out.flash} errors=${errors.length}${errors.length ? " " + errors[0] : ""}`);
}
await browser.close();
process.exit(bad ? 1 : 0);
