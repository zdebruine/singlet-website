// Design lab: capture what a crawling agent sees of a site, three ways.
//   1. raw      one HTTP GET, no JavaScript (what a fetch-based agent reads)
//   2. desktop  1440x900 rendered, one screenshot per screen while scrolling
//   3. mobile   390x844 rendered, the first screens
// plus measured facts (timing, bytes, accessibility checks, calls to action, overflow).
//
//   node scripts/design-lab/capture.mjs --run baseline [--only singlet,cellxgene] [--sites scripts/design-lab/sites.json]
//
// Output: design-lab-out/<run>/<id>/{desktop-NN.jpg, mobile-NN.jpg, facts.json, rendered.txt, raw.txt}
// One page load per viewport per site, default Playwright user agent; a site that refuses it is recorded as blocked.
import { chromium } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const RUN = arg("run", "baseline");
const SITES_FILE = arg("sites", "scripts/design-lab/sites.json");
const ONLY = arg("only", "")?.split(",").filter(Boolean);
const SCHEME = arg("scheme", "light");
const OUT = path.resolve(arg("out", "design-lab-out"), RUN);
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
const MAX_DESKTOP_SCREENS = Number(arg("screens", 7));
const MAX_MOBILE_SCREENS = 4;
const AXE_URL = "https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const htmlToText = (html) =>
  html
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const words = (s) => (s.match(/\b[\p{L}\p{N}][\p{L}\p{N}'’.-]*\b/gu) ?? []).length;

async function head(url) {
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000) });
    const body = await r.text();
    const type = r.headers.get("content-type") ?? "";
    return { status: r.status, bytes: body.length, type, looksHtml: /<html/i.test(body.slice(0, 2000)) };
  } catch (e) {
    return { status: 0, error: String(e).slice(0, 120) };
  }
}

/** What one GET without JavaScript returns. */
async function rawFetch(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30000) });
    const html = await r.text();
    const ms = Date.now() - t0;
    const bodyHtml = html.replace(/[\s\S]*?<body[^>]*>/i, "");
    const text = htmlToText(bodyHtml);
    const pick = (re) => (html.match(re)?.[1] ?? "").trim();
    const origin = new URL(r.url).origin;
    const [robots, llms, sitemap] = await Promise.all([head(`${origin}/robots.txt`), head(`${origin}/llms.txt`), head(`${origin}/sitemap.xml`)]);
    return {
      status: r.status,
      finalUrl: r.url,
      ms,
      htmlBytes: html.length,
      title: pick(/<title[^>]*>([\s\S]*?)<\/title>/i),
      metaDescription: pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i),
      ogImage: pick(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i),
      canonical: pick(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i),
      jsonLdBlocks: (html.match(/application\/ld\+json/gi) ?? []).length,
      h1: [...bodyHtml.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => htmlToText(m[1])).slice(0, 5),
      h2: [...bodyHtml.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => htmlToText(m[1])).slice(0, 30),
      links: (bodyHtml.match(/<a\b[^>]*href=/gi) ?? []).length,
      bodyWords: words(text),
      text,
      robotsTxt: robots.status === 200 && !robots.looksHtml,
      llmsTxt: llms.status === 200 && !llms.looksHtml ? llms.bytes : 0,
      sitemapXml: sitemap.status === 200 && /xml/.test(sitemap.type ?? ""),
    };
  } catch (e) {
    return { status: 0, error: String(e).slice(0, 200), ms: Date.now() - t0, bodyWords: 0, text: "" };
  }
}

/** Runs in the page before any script: records LCP and CLS. */
function vitalsInit() {
  window.__lab = { lcp: 0, cls: 0 };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lab.lcp = Math.max(window.__lab.lcp, e.startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.__lab.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
    /* older engine */
  }
}

/** Facts read from the rendered DOM. */
function domFacts() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const txt = (el) => (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const fold = [...document.querySelectorAll("a[href], button, input[type=submit], [role=button]")]
    .filter((el) => vis(el) && el.getBoundingClientRect().top < vh && el.getBoundingClientRect().bottom > 0)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const filled = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
      return { text: txt(el).slice(0, 60), tag: el.tagName.toLowerCase(), w: Math.round(r.width), h: Math.round(r.height), y: Math.round(r.top), filled, inNav: !!el.closest("nav, header") };
    })
    .filter((x) => x.text);
  const headings = [...document.querySelectorAll("h1, h2, h3")].filter(vis).map((h) => ({ level: Number(h.tagName[1]), text: txt(h).slice(0, 110), px: Math.round(parseFloat(getComputedStyle(h).fontSize)) })).slice(0, 60);
  const h1All = [...document.querySelectorAll("h1")].map((h) => ({ text: txt(h).slice(0, 110) || h.textContent.trim().slice(0, 110), visible: vis(h) && h.getBoundingClientRect().width > 8 && !/sr-only|visually-hidden/.test(h.className) }));
  const imgs = [...document.querySelectorAll("img")].filter(vis);
  const inputs = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")].filter(vis);
  const labelled = inputs.filter((i) => i.getAttribute("aria-label") || i.getAttribute("aria-labelledby") || (i.id && document.querySelector(`label[for="${CSS.escape(i.id)}"]`)) || i.closest("label"));
  // Share of text set smaller than 12px, and the body copy size.
  const sizes = {};
  let small = 0;
  let total = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.nodeValue.trim();
    if (!t || !n.parentElement || !vis(n.parentElement)) continue;
    const px = Math.round(parseFloat(getComputedStyle(n.parentElement).fontSize));
    sizes[px] = (sizes[px] ?? 0) + t.length;
    total += t.length;
    if (px < 12) small += t.length;
  }
  const bodyPx = Number(Object.entries(sizes).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0);
  const fonts = [...new Set([...document.querySelectorAll("h1, h2, p, button, code")].slice(0, 80).map((el) => getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim()))].slice(0, 6);
  const tapTargets = [...document.querySelectorAll("a[href], button")].filter(vis);
  const smallTaps = tapTargets.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width < 24 || r.height < 24;
  }).length;
  return {
    title: document.title,
    lang: document.documentElement.lang || null,
    pageHeight: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - vw),
    domNodes: document.querySelectorAll("*").length,
    landmarks: { header: document.querySelectorAll("header, [role=banner]").length, nav: document.querySelectorAll("nav, [role=navigation]").length, main: document.querySelectorAll("main, [role=main]").length, footer: document.querySelectorAll("footer, [role=contentinfo]").length },
    h1: h1All,
    headings,
    aboveFoldActions: fold.slice(0, 40),
    images: { count: imgs.length, withoutAlt: imgs.filter((i) => !i.hasAttribute("alt")).length },
    svgCount: [...document.querySelectorAll("svg")].filter(vis).length,
    videoCount: document.querySelectorAll("video").length,
    canvasCount: document.querySelectorAll("canvas").length,
    inputs: { count: inputs.length, labelled: labelled.length },
    links: { total: document.querySelectorAll("a[href]").length, external: [...document.querySelectorAll("a[href]")].filter((a) => a.host && a.host !== location.host).length },
    codeBlocks: document.querySelectorAll("pre, code").length,
    textPx: { body: bodyPx, shareUnder12px: total ? +(small / total).toFixed(3) : 0 },
    fonts,
    tapTargets: { count: tapTargets.length, under24px: smallTaps },
    jsonLd: document.querySelectorAll('script[type="application/ld+json"]').length,
    // The main text field of the first view (a search or prompt box), when there is one.
    heroInput: (() => {
      const f = [...document.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true], [role=combobox], [role=searchbox]")]
        .filter((el) => vis(el) && el.getBoundingClientRect().top < vh && el.getBoundingClientRect().width > 180)
        .sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
      if (!f) return null;
      const r = f.getBoundingClientRect();
      const cs = getComputedStyle(f);
      return { w: Math.round(r.width), h: Math.round(r.height), y: Math.round(r.top), fontPx: Math.round(parseFloat(cs.fontSize)), placeholder: (f.getAttribute("placeholder") || f.getAttribute("aria-label") || "").slice(0, 90) };
    })(),
    renderedWords: (document.body.innerText.match(/\b[\p{L}\p{N}][\p{L}\p{N}'’.-]*\b/gu) ?? []).length,
  };
}

async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 9000 }).catch(() => {});
  await sleep(1200);
}

/** Installed in the page: the element that scrolls the content (the window, or an inner panel on app-shell sites). */
function scrollerInit() {
  window.__labScroller = () => {
    const doc = document.scrollingElement || document.documentElement;
    if (doc.scrollHeight > window.innerHeight + 40) return doc;
    let best = null;
    for (const el of document.querySelectorAll("body *")) {
      if (el.scrollHeight <= el.clientHeight + 200 || el.clientHeight < window.innerHeight * 0.5) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== "auto" && oy !== "scroll" && oy !== "overlay") continue;
      if (!best || el.clientWidth * el.clientHeight > best.clientWidth * best.clientHeight) best = el;
    }
    return best || doc;
  };
}

/** Scroll to the bottom once so lazy content and scroll-in animations have run, then return to the top. */
async function primeScroll(page, cap = 14000) {
  await page.evaluate(async (cap) => {
    const sc = window.__labScroller();
    const h = Math.min(sc.scrollHeight, cap);
    for (let y = 0; y < h; y += 500) {
      sc.scrollTop = y;
      await new Promise((r) => setTimeout(r, 110));
    }
    sc.scrollTop = 0;
  }, cap);
  await sleep(900);
}

async function shootScreens(page, dir, prefix, vp, max) {
  const height = await page.evaluate(() => window.__labScroller().scrollHeight);
  const n = Math.min(max, Math.max(1, Math.ceil(height / vp.height)));
  const files = [];
  for (let i = 0; i < n; i++) {
    await page.evaluate((y) => (window.__labScroller().scrollTop = y), i * vp.height);
    await sleep(i === 0 ? 300 : 650);
    const f = `${prefix}-${String(i + 1).padStart(2, "0")}.jpg`;
    await page.screenshot({ path: path.join(dir, f), type: "jpeg", quality: 82 });
    files.push(f);
  }
  await page.evaluate(() => (window.__labScroller().scrollTop = 0));
  return { files, screensTotal: Math.ceil(height / vp.height), pageHeight: height };
}

async function captureSite(browser, site, axeSource) {
  const dir = path.join(OUT, site.id);
  await fs.mkdir(dir, { recursive: true });
  // `shownAs`: the address the page is meant for, when a preview deployment is captured in its place.
  const facts = { id: site.id, name: site.name, url: site.url, shownAs: site.shownAs ?? site.url, kind: site.kind, capturedAt: new Date().toISOString(), scheme: SCHEME };

  // 1. raw
  const raw = await rawFetch(site.url);
  await fs.writeFile(path.join(dir, "raw.txt"), raw.text ?? "");
  facts.raw = { ...raw, text: undefined, textPreview: (raw.text ?? "").slice(0, 600) };

  // 2. desktop
  const ctx = await browser.newContext({ viewport: DESKTOP, colorScheme: SCHEME, bypassCSP: true, locale: "en-US" });
  await ctx.addInitScript(vitalsInit);
  await ctx.addInitScript(scrollerInit);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  let bytes = 0;
  let requests = 0;
  const consoleErrors = [];
  cdp.on("Network.loadingFinished", (e) => {
    bytes += e.encodedDataLength;
    requests += 1;
  });
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 160)}`));
  try {
    // Open a small file of the same origin first, then measure with the HTTP cache off. The timings then describe
    // how the page loads over an open connection in a running browser, the same for every site, and leave out
    // the cost of starting a browser process for the origin (large and uneven in a headless browser).
    await page.goto(new URL("/robots.txt", site.url).href, { waitUntil: "load", timeout: 20000 }).catch(() => {});
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    bytes = 0;
    requests = 0;
    consoleErrors.length = 0;
    const resp = await page.goto(site.url, { waitUntil: "load", timeout: 60000 });
    facts.desktop = { status: resp?.status() ?? 0, finalUrl: page.url() };
    await settle(page);
    // First view exactly as it loads, before any scrolling.
    await page.screenshot({ path: path.join(dir, "desktop-00-first-view.jpg"), type: "jpeg", quality: 82 });
    facts.desktop.dom = await page.evaluate(domFacts);
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0];
      const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
      return { ttfb: Math.round(n?.responseStart ?? 0), domContentLoaded: Math.round(n?.domContentLoadedEventEnd ?? 0), load: Math.round(n?.loadEventEnd ?? 0), fcp: Math.round(fcp), lcp: Math.round(window.__lab?.lcp ?? 0) };
    });
    facts.desktop.timing = nav;
    facts.desktop.transfer = { kb: Math.round(bytes / 1024), requests };
    await primeScroll(page);
    facts.desktop.cls = +(await page.evaluate(() => window.__lab?.cls ?? 0)).toFixed(3);
    facts.desktop.screens = await shootScreens(page, dir, "desktop", DESKTOP, MAX_DESKTOP_SCREENS);
    await fs.writeFile(path.join(dir, "rendered.txt"), (await page.evaluate(() => document.body.innerText)).replace(/\n{3,}/g, "\n\n"));
    if (axeSource) {
      try {
        await page.addScriptTag({ content: axeSource });
        const res = await page.evaluate(async () => {
          const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, resultTypes: ["violations"] });
          return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
        });
        const by = (impact) => res.filter((v) => v.impact === impact).reduce((n, v) => n + v.nodes, 0);
        facts.desktop.axe = { rules: res.length, critical: by("critical"), serious: by("serious"), moderate: by("moderate"), minor: by("minor"), contrastNodes: res.find((v) => v.id === "color-contrast")?.nodes ?? 0, ids: res.map((v) => `${v.id}(${v.nodes})`) };
      } catch (e) {
        facts.desktop.axe = { error: String(e).slice(0, 160) };
      }
    }
    facts.desktop.consoleErrors = consoleErrors.slice(0, 8);
  } catch (e) {
    facts.desktop = { ...(facts.desktop ?? {}), error: String(e).slice(0, 240) };
  }
  await ctx.close();

  // 3. mobile
  const mctx = await browser.newContext({ viewport: MOBILE, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: SCHEME, locale: "en-US" });
  await mctx.addInitScript(scrollerInit);
  const mpage = await mctx.newPage();
  try {
    await mpage.goto(site.url, { waitUntil: "load", timeout: 60000 });
    await settle(mpage);
    await mpage.screenshot({ path: path.join(dir, "mobile-00-first-view.jpg"), type: "jpeg", quality: 78 });
    const dom = await mpage.evaluate(domFacts);
    await primeScroll(mpage, 9000);
    facts.mobile = { horizontalOverflowPx: dom.horizontalOverflowPx, pageHeight: dom.pageHeight, tapTargets: dom.tapTargets, textPx: dom.textPx, aboveFoldActions: dom.aboveFoldActions.slice(0, 15), screens: await shootScreens(mpage, dir, "mobile", MOBILE, MAX_MOBILE_SCREENS) };
  } catch (e) {
    facts.mobile = { error: String(e).slice(0, 240) };
  }
  await mctx.close();

  await fs.writeFile(path.join(dir, "facts.json"), JSON.stringify(facts, null, 2));
  return facts;
}

const all = JSON.parse(await fs.readFile(SITES_FILE, "utf8"));
const sites = ONLY?.length ? all.filter((s) => ONLY.includes(s.id)) : all;
await fs.mkdir(OUT, { recursive: true });
let axeSource = null;
try {
  axeSource = await (await fetch(AXE_URL, { signal: AbortSignal.timeout(20000) })).text();
} catch {
  console.error("axe-core not fetched; accessibility checks skipped");
}
// LAB_CHROMIUM points at an installed Chromium when the one this Playwright version expects is not downloaded.
const browser = await chromium.launch(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {});
const CONC = Number(arg("conc", 3));
const queue = [...sites];
const done = [];
await Promise.all(
  Array.from({ length: Math.min(CONC, queue.length) }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const t0 = Date.now();
      try {
        const f = await captureSite(browser, s, axeSource);
        done.push(f);
        console.log(`${s.id.padEnd(14)} raw=${f.raw.status} words(raw/rendered)=${f.raw.bodyWords}/${f.desktop?.dom?.renderedWords ?? "?"} desktop=${f.desktop?.status ?? "ERR"} screens=${f.desktop?.screens?.screensTotal ?? "?"} ${Math.round((Date.now() - t0) / 1000)}s ${f.desktop?.error ?? ""}`);
      } catch (e) {
        console.log(`${s.id.padEnd(14)} FAILED ${String(e).slice(0, 200)}`);
      }
    }
  })
);
await browser.close();
