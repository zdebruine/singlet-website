// The former beta hosts after the D-180 cutover (one site, singlet.bio):
//   beta-data.singlet.bio/*  -> 301 (GET/HEAD) or 308 (other methods) to data.singlet.bio, same path
//   beta.singlet.bio/*       -> 301 to singlet.bio, same path, except the campaign's uploads: /api/ingest/* and any non-GET/HEAD request
//                               are forwarded unchanged to the Pages project `singlet-beta`, which binds the same catalog and bucket as
//                               singlet.bio and holds the ingest token the cluster shippers and the catalog cron use. Once they post to
//                               singlet.bio the forwarding can go.
// Deployed twice: `npx wrangler deploy` (beta-singlet-proxy, beta.singlet.bio) and `npx wrangler deploy -c wrangler.data.toml`
// (singlet-data-beta, beta-data.singlet.bio).
const UPSTREAM = "singlet-beta.pages.dev";
const SITE = "https://singlet.bio";
const DATA = "https://data.singlet.bio";

const moved = (base, url, code) => Response.redirect(new URL(url.pathname + url.search, base).toString(), code);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const read = request.method === "GET" || request.method === "HEAD";
    if (url.hostname === "beta-data.singlet.bio") return moved(DATA, url, read ? 301 : 308);
    if (read && !url.pathname.startsWith("/api/ingest/")) return moved(SITE, url, 301);
    const host = url.host;
    url.hostname = UPSTREAM;
    url.port = "";
    const res = await fetch(new Request(url, request), { redirect: "manual" });
    const out = new Response(res.body, res);
    const loc = out.headers.get("location");
    if (loc) out.headers.set("location", loc.replace(UPSTREAM, host));
    out.headers.set("X-Robots-Tag", "noindex, nofollow");
    return out;
  },
};
