// Design lab: serve the production build the way Cloudflare Pages does, for local captures.
//   node scripts/design-lab/serve-dist.mjs [port]      (default 8790)
// Static files first, /about -> about.html, the app's routes -> spa.html (public/_redirects), anything else ->
// index.html, and /api/* passed to the
// live API (read-only GETs), since Pages Functions do not run here.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const PORT = Number(process.argv[2] ?? 8790);
const DIST = path.resolve("dist");
const API = process.env.API_TARGET ?? "https://singlet.bio";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".webmanifest": "application/manifest+json" };

// public/_redirects: the routes that get the empty app shell ("/study/*  /spa  200").
const shellRules = fs
  .readFileSync(path.join(DIST, "_redirects"), "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim().split(/\s+/))
  .filter((r) => r.length === 3 && r[1] === "/spa" && r[2] === "200")
  .map((r) => r[0]);
const isShellRoute = (p) => shellRules.some((rule) => (rule.endsWith("/*") ? p.startsWith(rule.slice(0, -1)) : p === rule));

const fileFor = (urlPath) => {
  const clean = decodeURIComponent(urlPath.split("?")[0]).replace(/\/+$/, "") || "/";
  if (isShellRoute(clean)) return path.join(DIST, "spa.html");
  const candidates = clean === "/" ? ["index.html"] : [clean.slice(1), `${clean.slice(1)}.html`, `${clean.slice(1)}/index.html`];
  for (const c of candidates) {
    const f = path.join(DIST, c);
    if (f.startsWith(DIST) && fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  // No file: Pages falls back to index.html for a path that does not look like a file.
  return path.extname(clean) ? null : path.join(DIST, "index.html");
};

http
  .createServer(async (req, res) => {
    try {
      if (req.url.startsWith("/api/")) {
        if (req.method !== "GET") return res.writeHead(405).end();
        const r = await fetch(API + req.url, { signal: AbortSignal.timeout(20000) });
        res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      const f = fileFor(req.url);
      if (!f) return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      const ext = path.extname(f);
      const headers = { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": f.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache" };
      const body = fs.readFileSync(f);
      // Pages compresses text responses; do the same so transfer sizes are comparable.
      if (/html|javascript|css|json|svg|text|xml/.test(headers["content-type"]) && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "")) {
        headers["content-encoding"] = "gzip";
        return res.writeHead(200, headers).end(zlib.gzipSync(body));
      }
      res.writeHead(200, headers).end(body);
    } catch (e) {
      res.writeHead(502, { "content-type": "text/plain" }).end(String(e).slice(0, 200));
    }
  })
  .listen(PORT, () => console.log(`dist on http://localhost:${PORT}`));
