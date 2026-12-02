// Design lab: screenshot named sections of one page, for checking work in progress.
//   node scripts/design-lab/shots.mjs <url> <out-dir> <phone|desktop> [light|dark] id1,id2,...
import { chromium } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

const [url, out, device = "phone", scheme = "light", ids = ""] = process.argv.slice(2);
const phone = device === "phone";
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {});
const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: scheme } : { viewport: { width: 1440, height: 900 }, colorScheme: scheme });
const page = await ctx.newPage();
await page.goto(url, { waitUntil: "networkidle" });
// Run scroll-in effects once.
await page.evaluate(async () => {
  for (let y = 0; y < document.body.scrollHeight; y += 600) {
    window.scrollTo(0, y);
    await new Promise((r) => setTimeout(r, 60));
  }
  window.scrollTo(0, 0);
});
for (const id of ids.split(",").filter(Boolean)) {
  const ok = await page.evaluate((id) => {
    const el = document.getElementById(id);
    if (!el) return false;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 56);
    return true;
  }, id);
  if (!ok) {
    console.log(`no #${id}`);
    continue;
  }
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(out, `${device}-${scheme}-${id}.jpg`), type: "jpeg", quality: 80 });
  console.log(`${device}-${scheme}-${id}.jpg`);
}
await browser.close();
