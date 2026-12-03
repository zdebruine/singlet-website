// Design lab: turn a capture (capture.mjs) into one evidence sheet per site for the judges.
//   node scripts/design-lab/bundle.mjs --run baseline
// Writes design-lab-out/<run>/<id>/evidence.md
import { chromium } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const RUN = arg("run", "baseline");
const OUT = path.resolve(arg("out", "design-lab-out"), RUN);

const browser = await chromium.launch(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {});
const sheetPage = await browser.newPage();

/** One image holding several screenshots side by side, so a reviewer reads the whole page at a glance. */
async function contactSheet(dir, shots, out, cols, cellW, cellH) {
  if (!shots.length) return false;
  const rows = Math.ceil(shots.length / cols);
  const html = `<!doctype html><body style="margin:0;background:#888;display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:6px;padding:6px;width:max-content">${shots
    .map((f, i) => `<div style="position:relative;width:${cellW}px;height:${cellH}px"><img src="${f}" style="width:100%;height:100%;display:block"><span style="position:absolute;left:0;top:0;background:#000;color:#fff;font:12px sans-serif;padding:1px 5px">${i + 1}</span></div>`)
    .join("")}</body>`;
  const tmp = path.join(dir, "_sheet.html");
  await fs.writeFile(tmp, html);
  await sheetPage.setViewportSize({ width: cols * (cellW + 6) + 6, height: rows * (cellH + 6) + 6 });
  await sheetPage.goto(pathToFileURL(tmp).href);
  await sheetPage.waitForLoadState("load");
  await sheetPage.screenshot({ path: path.join(dir, out), type: "jpeg", quality: 80 });
  await fs.rm(tmp);
  return true;
}

const yes = (b) => (b ? "yes" : "no");
const ms = (n) => (n == null ? "n/a" : `${(n / 1000).toFixed(2)} s`);

for (const id of await fs.readdir(OUT)) {
  const dir = path.join(OUT, id);
  let f;
  try {
    f = JSON.parse(await fs.readFile(path.join(dir, "facts.json"), "utf8"));
  } catch {
    continue;
  }
  const d = f.desktop ?? {};
  const dom = d.dom ?? {};
  const m = f.mobile ?? {};
  const files = (await fs.readdir(dir)).filter((x) => x.endsWith(".jpg")).sort();
  const desktopShots = files.filter((x) => /^desktop-0[1-9]/.test(x));
  const mobileShots = files.filter((x) => /^mobile-0[1-9]/.test(x));
  // Screens 2 onward, six to a sheet at half size; the first three phone screens side by side.
  const rest = desktopShots.slice(1, 7);
  const hasSheet = await contactSheet(dir, rest, "sheet-desktop.jpg", 2, 720, 450);
  const phones = ["mobile-00-first-view.jpg", ...mobileShots.slice(1, 3)].filter((x) => files.includes(x));
  await contactSheet(dir, phones, "sheet-mobile.jpg", phones.length, 390, 844);
  const rendered = await fs.readFile(path.join(dir, "rendered.txt"), "utf8").catch(() => "");
  const raw = await fs.readFile(path.join(dir, "raw.txt"), "utf8").catch(() => "");
  const fold = (dom.aboveFoldActions ?? []).filter((a) => !a.inNav).map((a) => `${a.text}${a.filled ? " [filled]" : ""}`);
  const navActions = (dom.aboveFoldActions ?? []).filter((a) => a.inNav).map((a) => a.text);
  const abs = (x) => path.join(dir, x).replace(/\\/g, "/");

  const md = `# ${f.name}
URL: ${f.shownAs ?? f.url}

## Screenshots (read all three images)
1. First view, desktop 1440x900, light scheme, exactly as it loaded:
   ${abs("desktop-00-first-view.jpg")}
2. ${hasSheet ? `The next ${rest.length} desktop screens (numbered, top to bottom, half size), after the page was scrolled once:
   ${abs("sheet-desktop.jpg")}` : "The page is a single screen; there is nothing below the first view."}
3. Phone 390x844: the first ${phones.length} screens side by side:
   ${abs("sheet-mobile.jpg")}
Page length: ${d.screens?.screensTotal ?? "?"} desktop screens (${d.screens?.pageHeight ?? dom.pageHeight ?? "?"} px).

## What a fetch without JavaScript returns
- HTTP status: ${f.raw?.status}; HTML ${Math.round((f.raw?.htmlBytes ?? 0) / 1024)} KB; response ${f.raw?.ms} ms
- Words of body text in the raw HTML: ${f.raw?.bodyWords} (the rendered page shows ${dom.renderedWords ?? "?"})
- <title>: ${f.raw?.title || "(none)"}
- meta description: ${f.raw?.metaDescription || "(none)"}
- h1 in raw HTML: ${(f.raw?.h1 ?? []).join(" | ") || "(none)"}
- h2 in raw HTML: ${(f.raw?.h2 ?? []).slice(0, 12).join(" | ") || "(none)"}
- links in raw HTML: ${f.raw?.links ?? 0}; JSON-LD blocks: ${f.raw?.jsonLdBlocks ?? 0}; canonical: ${yes(f.raw?.canonical)}; og:image: ${yes(f.raw?.ogImage)}
- /robots.txt: ${yes(f.raw?.robotsTxt)}; /sitemap.xml: ${yes(f.raw?.sitemapXml)}; /llms.txt: ${f.raw?.llmsTxt ? `yes (${f.raw.llmsTxt} bytes)` : "no"}
- Raw text, first 700 characters: ${raw.slice(0, 700) || "(empty)"}

## Measured in a rendered desktop browser
Timings are for a load over an already-open connection with the HTTP cache off (the same for every site).
- First contentful paint ${ms(d.timing?.fcp)}; largest contentful paint ${ms(d.timing?.lcp)}; load event ${ms(d.timing?.load)}; layout shift (CLS) ${d.cls ?? "n/a"}
- Transferred ${d.transfer?.kb ?? "?"} KB in ${d.transfer?.requests ?? "?"} requests
- Accessibility (axe-core, WCAG 2 A/AA): ${d.axe?.error ? "not run" : `${d.axe?.critical ?? 0} critical, ${d.axe?.serious ?? 0} serious, ${d.axe?.moderate ?? 0} moderate failing elements; ${d.axe?.contrastNodes ?? 0} low-contrast text elements; rules: ${(d.axe?.ids ?? []).join(", ") || "none"}`}
- h1 elements: ${(dom.h1 ?? []).map((h) => `"${h.text}"${h.visible ? "" : " (visually hidden)"}`).join("; ") || "none"}
- Landmarks: header ${dom.landmarks?.header ?? 0}, nav ${dom.landmarks?.nav ?? 0}, main ${dom.landmarks?.main ?? 0}, footer ${dom.landmarks?.footer ?? 0}; html lang: ${dom.lang ?? "missing"}
- Images ${dom.images?.count ?? 0} (${dom.images?.withoutAlt ?? 0} without alt); inline SVG ${dom.svgCount ?? 0}; video ${dom.videoCount ?? 0}; canvas ${dom.canvasCount ?? 0}; code blocks ${dom.codeBlocks ?? 0}
- Form fields ${dom.inputs?.count ?? 0} (${dom.inputs?.labelled ?? 0} labelled); links ${dom.links?.total ?? 0} (${dom.links?.external ?? 0} external)
- Body text size ${dom.textPx?.body ?? "?"} px; share of text under 12 px: ${((dom.textPx?.shareUnder12px ?? 0) * 100).toFixed(1)}%; fonts: ${(dom.fonts ?? []).join(", ")}
- Console errors on load: ${(d.consoleErrors ?? []).length}
- Navigation labels in the first view: ${navActions.slice(0, 16).join(" · ") || "(none found)"}
- Other actions in the first view: ${fold.slice(0, 16).join(" · ") || "(none found)"}

## Measured on the phone viewport
- Horizontal overflow: ${m.horizontalOverflowPx ?? "?"} px; page length ${m.pageHeight ?? "?"} px
- Tap targets smaller than 24 px on a side: ${m.tapTargets?.under24px ?? "?"} of ${m.tapTargets?.count ?? "?"}
- Body text size ${m.textPx?.body ?? "?"} px

## Headings as rendered (level, size, text)
${(dom.headings ?? []).slice(0, 28).map((h) => `- h${h.level} ${h.px}px: ${h.text}`).join("\n") || "(none)"}

## Rendered text, first 2,600 characters
${rendered.slice(0, 2600)}
`;
  await fs.writeFile(path.join(dir, "evidence.md"), md);
  console.log(`${id}: evidence.md (${desktopShots.length} desktop, ${mobileShots.length} phone screens)`);
}
await browser.close();
