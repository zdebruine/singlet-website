/**
 * The singlet.bio blog (/blog/). Posts are whole HTML pages in the private R2 bucket `singlet-blog` (binding BLOG):
 *
 *   index.json               { posts: BlogPost[] }: metadata and status of every post, newest first
 *   posts/<slug>/index.html  the page, built from singlet-agents/blog (template + body)
 *   posts/<slug>/og.png      optional share card
 *
 * Drafts are uploaded by `python blog/upload.py` in singlet-agents and are visible only to blog admins (BLOG_ADMINS,
 * falling back to ANALYTICS_ADMINS). An admin publishes or unpublishes from the page itself (POST /api/admin/blog),
 * which rewrites index.json; nothing is written to D1. A published page is served without its draft box.
 */
import { isAnalyticsAdmin } from "../api/admin/analytics";
import { CHROME_CSS, CHROME_TOKENS, FOOTER_HTML, HEADER_HTML } from "./blog-chrome";

export type BlogStatus = "draft" | "published";

export interface BlogPost {
  slug: string;
  title: string;
  dek: string;
  type: string;
  date: string;
  author: string;
  status: BlogStatus;
  published_at?: string;
  updated_at?: string;
}

export interface BlogIndex {
  posts: BlogPost[];
}

export interface BlogEnv {
  BLOG?: R2Bucket;
  BLOG_ADMINS?: string;
  ANALYTICS_ADMINS?: string;
}

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INDEX_KEY = "index.json";

export function isBlogAdmin(userId: string | undefined, env: BlogEnv): boolean {
  return !!userId && isAnalyticsAdmin(userId, env.BLOG_ADMINS ?? env.ANALYTICS_ADMINS);
}

export async function readIndex(bucket: R2Bucket): Promise<BlogIndex> {
  const obj = await bucket.get(INDEX_KEY);
  if (!obj) return { posts: [] };
  const doc = (await obj.json()) as Partial<BlogIndex>;
  return { posts: Array.isArray(doc.posts) ? doc.posts.filter((p) => p && SLUG_RE.test(p.slug)) : [] };
}

export async function writeIndex(bucket: R2Bucket, index: BlogIndex): Promise<void> {
  await bucket.put(INDEX_KEY, JSON.stringify(index, null, 2), { httpMetadata: { contentType: "application/json" } });
}

/** Set a post's status. Publishing stamps published_at the first time; unpublishing keeps it. Null when the slug is unknown. */
export function setStatus(index: BlogIndex, slug: string, status: BlogStatus, now: string): BlogIndex | null {
  const post = index.posts.find((p) => p.slug === slug);
  if (!post) return null;
  const next = { ...post, status, updated_at: now };
  if (status === "published" && !post.published_at) next.published_at = now;
  return { posts: index.posts.map((p) => (p.slug === slug ? next : p)) };
}

/** Published posts for everyone; every post for an admin. Newest first by publication (or draft) date. */
export function visiblePosts(index: BlogIndex, admin: boolean): BlogPost[] {
  const key = (p: BlogPost) => p.published_at ?? p.date;
  return index.posts.filter((p) => admin || p.status === "published").sort((a, b) => key(b).localeCompare(key(a)));
}

/** Remove the review box drafts carry at the top of <main>. It holds no nested <div>. */
export function stripDraftBox(html: string): string {
  return html.replace(/<div class="draft">[\s\S]*?<\/div>\s*/, "");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function displayDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

/** Publish is the page's one filled button; Unpublish is a quiet underlined word. Inline styles, so the form looks the same on a post built with any template. */
function statusForm(post: BlogPost, back: string): string {
  const publish = post.status !== "published";
  const look = publish
    ? "height:30px;padding:0 12px;border:0;border-radius:3px;background:var(--btn,#0B7A6E);color:var(--btn-ink,#fff);font:500 13px/30px 'IBM Plex Sans',system-ui,sans-serif"
    : "padding:0;border:0;background:none;color:var(--ink2,#5b6166);font:400 13px/20px 'IBM Plex Sans',system-ui,sans-serif;text-decoration:underline;text-underline-offset:3px";
  return `<form method="post" action="/api/admin/blog" style="display:inline;margin:0">
<input type="hidden" name="slug" value="${esc(post.slug)}"><input type="hidden" name="action" value="${publish ? "publish" : "unpublish"}"><input type="hidden" name="return" value="${esc(back)}">
<button type="submit" style="cursor:pointer;${look}">${publish ? "Publish" : "Unpublish"}</button></form>`;
}

/** The line an admin sees above a post: its status and the button that changes it. Its own small stylesheet, so it reads the same over any template. */
export function adminBar(post: BlogPost): string {
  const label = post.status === "published" ? `Published ${displayDate(post.published_at ?? post.date)}` : "Draft: only blog admins can see this page";
  return `<style>.sb-adm{border-bottom:1px solid var(--hair,#e6e8e8);background:var(--bg,#fcfcfb);color:var(--ink2,#5b6166);font:13px/20px 'IBM Plex Sans',system-ui,sans-serif}
.sb-adm>div{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;max-width:1376px;margin:0 auto;padding:8px 20px}
.sb-adm b{font-weight:600;color:var(--ink,#15181a)}.sb-adm a{color:inherit;text-decoration:underline;text-underline-offset:3px}
@media(min-width:768px){.sb-adm>div{padding:8px 32px}}</style>
<div class="sb-adm" role="region" aria-label="Admin"><div><span><b>Admin</b> · ${esc(label)} · <a href="/blog/">All posts</a></span>${statusForm(post, `/blog/${post.slug}/`)}</div></div>`;
}

/** A published page loses its draft box for everyone; an admin also gets the admin bar after <body>. */
export function preparePost(html: string, post: BlogPost, admin: boolean): string {
  const page = post.status === "published" ? stripDraftBox(html) : html;
  return admin ? page.replace(/<body([^>]*)>/, (m) => `${m}\n${adminBar(post)}`) : page;
}

/** The index and the 404 page: the site's header and footer around the page's own content (blog-chrome.ts). */
const INDEX_CSS = `.bx{padding-top:48px;padding-bottom:96px}
.bx h1{margin:0;font-size:clamp(32px,3vw,44px);line-height:1.12;font-weight:400;letter-spacing:-.022em}
.bx-lede{max-width:40em;margin:16px 0 0;font-size:17px;line-height:27px;color:var(--ink2)}
.bx a{color:var(--ink);text-decoration:underline;text-decoration-color:var(--ink4);text-decoration-thickness:1px;text-underline-offset:3px}
.bx a:hover{text-decoration-color:var(--ink)}
.bx-note{margin:12px 0 0;font-size:13px;line-height:20px;color:var(--ink3)}
.bx-list{margin:40px 0 0;padding:0;list-style:none;border-bottom:1px solid var(--hair)}
.bx-row{padding:20px 0 22px;border-top:1px solid var(--hair)}
.bx-meta{display:flex;flex-wrap:wrap;gap:0 12px;font-size:13px;line-height:20px;color:var(--ink3)}
.bx-draft{color:var(--amber)}
.bx-row h2{margin:4px 0 0;font-size:20px;line-height:28px;font-weight:400;letter-spacing:-.005em}
.bx-row h2 a{text-decoration-color:transparent}
.bx-row h2 a:hover{text-decoration-color:var(--ink)}
.bx-row p{max-width:46em;margin:6px 0 0;font-size:15px;line-height:24px;color:var(--ink2)}
.bx-ctl{margin-top:10px}
.bx-none{margin:40px 0 0;color:var(--ink3)}
@media(min-width:900px){.bx{padding-left:calc(32px + 228px)}.bx-list{margin-left:-228px}.bx-row{display:grid;grid-template-columns:188px minmax(0,1fr);gap:0 40px}.bx-meta{flex-direction:column;padding-top:4px}.bx-row h2{margin-top:0}}
@media(min-width:1100px){.bx{padding-left:calc(32px + 272px)}.bx-list{margin-left:-272px}.bx-row{grid-template-columns:232px minmax(0,1fr)}}`;

function page(title: string, head: string, main: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${head}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="singlet.bio blog" href="/blog/feed.xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
${CHROME_TOKENS}
${CHROME_CSS}
${INDEX_CSS}
</style></head>
<body>
${HEADER_HTML}
<main class="sb-frame bx">
${main}
</main>
${FOOTER_HTML}
</body></html>`;
}

/** The list of posts: one plain row each, the date and type in the left column, the title and dek beside them. Drafts carry a "Draft" mark, and only admins see them. */
export function renderIndex(posts: BlogPost[], admin: boolean): string {
  const rows = posts
    .map((p) => {
      const draft = p.status !== "published";
      const when = p.published_at ?? p.date;
      const meta = `<time datetime="${esc(when.slice(0, 10))}">${esc(displayDate(when))}</time><span>${esc(p.type)}</span>${draft ? '<span class="bx-draft">Draft</span>' : ""}`;
      const controls = admin ? `<div class="bx-ctl">${statusForm(p, "/blog/")}</div>` : "";
      return `<li class="bx-row"><div class="bx-meta">${meta}</div><div><h2><a href="/blog/${esc(p.slug)}/">${esc(p.title)}</a></h2><p>${esc(p.dek)}</p>${controls}</div></li>`;
    })
    .join("\n");
  const note = admin ? `<p class="bx-note">Admin view: drafts are marked, and only blog admins can see them.</p>` : "";
  const head = `<meta name="description" content="News, research, guides and updates from singlet.bio, the open atlas of public single-cell RNA-seq data reprocessed from raw reads.">
<link rel="canonical" href="https://singlet.bio/blog/">
<meta property="og:type" content="website"><meta property="og:title" content="singlet.bio blog"><meta property="og:url" content="https://singlet.bio/blog/"><meta property="og:image" content="https://singlet.bio/og-image.png">
`;
  const main = `<h1>Blog</h1>
<p class="bx-lede">What we build, what we measure, and how to use it. <a href="/blog/feed.xml">Feed</a></p>
${note}
${rows ? `<ol class="bx-list">\n${rows}\n</ol>` : `<p class="bx-none">No posts yet.</p>`}`;
  return page("Blog · singlet.bio", head, main);
}

/** The page for a post that doesn't exist, or a draft asked for by someone who isn't an admin: the two look the same. */
export function renderNotFound(): string {
  return page("Not found · singlet.bio", `<meta name="robots" content="noindex">\n`, `<h1>Not found</h1>
<p class="bx-lede">There is no post at this address. <a href="/blog/">All posts</a></p>`);
}

/** Atom feed of published posts. */
export function renderFeed(posts: BlogPost[], origin: string): string {
  const published = posts.filter((p) => p.status === "published");
  const updated = published[0]?.published_at ?? new Date(0).toISOString();
  const entries = published
    .map((p) => {
      const url = `${origin}/blog/${p.slug}/`;
      const when = p.published_at ?? `${p.date}T12:00:00Z`;
      return `<entry><title>${esc(p.title)}</title><link href="${url}"/><id>${url}</id><published>${when}</published><updated>${p.updated_at ?? when}</updated><author><name>${esc(p.author)}</name></author><summary>${esc(p.dek)}</summary></entry>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>singlet.bio blog</title><link href="${origin}/blog/"/><link rel="self" href="${origin}/blog/feed.xml"/><id>${origin}/blog/</id><updated>${updated}</updated>
${entries}
</feed>`;
}

/**
 * Inline scripts a blog page may run, by hash: only the outline's scroll highlight, from the post template
 * (singlet-agents .claude/skills/singlet-blog/assets/template.html). Changing that script changes its hash: add the new
 * one here before uploading posts built with it, and drop the old one once every post is rebuilt.
 */
export const BLOG_SCRIPT_HASHES: readonly string[] = ["sha256-9zsBW7KW4l2cVmbSiNWWSUrsP04LT1NhvDK/+m8fgv4="];

/** Headers for blog pages: they are HTML documents, so they get a page CSP (inline styles and Google Fonts, and only the scripts in BLOG_SCRIPT_HASHES). */
export function pageHeaders(contentType: string, admin: boolean): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Cache-Control": admin ? "private, no-store" : "public, max-age=300",
    Vary: "Cookie",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Content-Security-Policy":
      `default-src 'none'; script-src ${BLOG_SCRIPT_HASHES.map((h) => `'${h}'`).join(" ")}; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  };
}

/** What the home page may show of a post: published posts only, newest first, and only these four fields. */
export interface LatestPost {
  title: string;
  dek: string;
  date: string;
  slug: string;
}

export function latestPublished(index: BlogIndex, limit = 3): LatestPost[] {
  return visiblePosts(index, false)
    .slice(0, Math.max(0, limit))
    .map((p) => ({ title: p.title, dek: p.dek, date: p.published_at ?? p.date, slug: p.slug }));
}
