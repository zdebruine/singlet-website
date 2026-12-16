// Writes real HTML for the pages listed in src/App.tsx PRERENDER, so a browser paints before any script runs and a
// program that does not run JavaScript still reads the page. Runs last in `npm run build`:
//
//   vite build                      -> dist/index.html (an empty shell) + assets
//   vite build --ssr ...            -> dist-ssr/entry-server.js
//   node scripts/prerender.mjs      -> dist/index.html, dist/about.html, ... with content; dist/spa.html keeps the shell
//
// public/_redirects sends the app's own routes to /spa, the shell with no page in it; any other path falls back
// to index.html, where public/route-guard.js keeps the home page hidden until the app has drawn the right page.
// A page that fails to render is left to the shell and reported; the build still succeeds.
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DIST = path.resolve("dist");
const shell = await fs.readFile(path.join(DIST, "index.html"), "utf8");
if (!shell.includes('<div id="root"></div>')) throw new Error("dist/index.html has no empty #root: was it already prerendered?");
await fs.writeFile(path.join(DIST, "spa.html"), shell);

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const setTag = (html, re, tag) => (re.test(html) ? html.replace(re, tag) : html.replace("</head>", `  ${tag}\n</head>`));

function withMeta(html, meta) {
  if (!meta) return html;
  const t = esc(meta.title);
  const d = esc(meta.description);
  let out = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`);
  out = setTag(out, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${d}" />`);
  out = setTag(out, /<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${esc(meta.url)}" />`);
  out = setTag(out, /<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${esc(meta.url)}" />`);
  out = setTag(out, /<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${t}" />`);
  out = setTag(out, /<meta property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${d}" />`);
  out = setTag(out, /<meta name="twitter:title"[^>]*\/>/, `<meta name="twitter:title" content="${t}" />`);
  out = setTag(out, /<meta name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${d}" />`);
  if (meta.noindex) out = out.replace("</head>", '  <meta name="robots" content="noindex, follow" />\n</head>');
  // The page's own hook reuses this element by id, so the browser does not add a second copy.
  if (meta.jsonLd) out = out.replace("</head>", `  <script type="application/ld+json" id="route-jsonld">${meta.jsonLd.replace(/</g, "\\u003c")}</script>\n</head>`);
  return out;
}

// The totals this build was made with, for functions/index.ts to swap for live ones (and for the app's first render, src/lib/snapshot.ts).
const built = JSON.parse(await fs.readFile(path.resolve("src/generated/landing-snapshot.json"), "utf8")).stats ?? {};
const totalsTag = `<script type="application/json" id="atlas-stats">${JSON.stringify({ cells_in_files: built.cells_in_files, samples_in_files: built.samples_in_files, studies_with_files: built.studies_with_files })}</script>`;

const { render, routes } = await import(pathToFileURL(path.resolve("dist-ssr/entry-server.js")).href);
let done = 0;
for (const route of routes) {
  try {
    const { html, meta } = await render(route);
    if (!html || html.length < 500) throw new Error(`only ${html?.length ?? 0} bytes of markup`);
    let page = withMeta(
      shell.replace("<html ", `<html data-page="${route}" `).replace('<div id="root"></div>', `<div id="root" data-prerendered="${route}">${html}</div>`),
      meta
    );
    if (route === "/") page = page.replace("</head>", `  ${totalsTag}\n</head>`);
    // /about is served from about.html (no trailing slash); / from index.html.
    const file = route === "/" ? "index.html" : `${route.slice(1)}.html`;
    await fs.mkdir(path.dirname(path.join(DIST, file)), { recursive: true });
    await fs.writeFile(path.join(DIST, file), page);
    const words = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
    console.log(`prerendered ${route.padEnd(16)} ${String(Math.round(page.length / 1024)).padStart(4)} KB  ${words} words`);
    done += 1;
  } catch (e) {
    console.warn(`prerender ${route} skipped: ${String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")}`);
  }
}
console.log(`prerender: ${done} of ${routes.length} pages`);
await fs.rm(path.resolve("dist-ssr"), { recursive: true, force: true });
