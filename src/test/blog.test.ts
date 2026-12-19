// @vitest-environment node
/**
 * The blog (functions/_shared/blog.ts): drafts are for admins only, publishing stamps the date once, a published page
 * loses its draft box, and the admin bar carries the publish form.
 */
import { describe, expect, it } from "vitest";
import { BLOG_SCRIPT_HASHES, latestPublished, isBlogAdmin, pageHeaders, preparePost, renderFeed, renderIndex, renderNotFound, setStatus, stripDraftBox, visiblePosts, type BlogIndex, type BlogPost } from "../../functions/_shared/blog";

const post = (slug: string, status: BlogPost["status"], date: string, extra: Partial<BlogPost> = {}): BlogPost => ({
  slug,
  title: `Title ${slug}`,
  dek: `Dek ${slug} & more`,
  type: "Research",
  date,
  author: "The Singlet team",
  status,
  ...extra,
});

const index: BlogIndex = {
  posts: [post("old-post", "published", "2026-10-01", { published_at: "2026-10-02T10:00:00Z" }), post("new-draft", "draft", "2026-11-01")],
};

const PAGE = `<html><body>\n<main>\n<div class="draft">\n<b>Draft</b><ol><li>confirm</li></ol>\n</div>\n<h1>Post</h1></main></body></html>`;

describe("blog", () => {
  it("names admins from BLOG_ADMINS, else ANALYTICS_ADMINS", () => {
    expect(isBlogAdmin("u1", { BLOG_ADMINS: "u0, u1" })).toBe(true);
    expect(isBlogAdmin("u1", { ANALYTICS_ADMINS: "u1" })).toBe(true);
    expect(isBlogAdmin("u1", { BLOG_ADMINS: "u2", ANALYTICS_ADMINS: "u1" })).toBe(false);
    expect(isBlogAdmin(undefined, { ANALYTICS_ADMINS: "u1" })).toBe(false);
  });

  it("shows drafts to admins only, newest first", () => {
    expect(visiblePosts(index, false).map((p) => p.slug)).toEqual(["old-post"]);
    expect(visiblePosts(index, true).map((p) => p.slug)).toEqual(["new-draft", "old-post"]);
  });

  it("stamps published_at on first publish and keeps it when unpublished", () => {
    const pub = setStatus(index, "new-draft", "published", "2026-11-03T09:00:00Z")!;
    expect(pub.posts[1]).toMatchObject({ status: "published", published_at: "2026-11-03T09:00:00Z" });
    const back = setStatus(pub, "new-draft", "draft", "2026-11-04T09:00:00Z")!;
    expect(back.posts[1]).toMatchObject({ status: "draft", published_at: "2026-11-03T09:00:00Z" });
    expect(setStatus(index, "missing", "published", "x")).toBeNull();
  });

  it("drops the draft box from published pages, for admins too, and adds the admin bar for admins", () => {
    expect(stripDraftBox(PAGE)).not.toContain("confirm");
    const draft = index.posts[1];
    expect(preparePost(PAGE, draft, true)).toContain("confirm");
    expect(preparePost(PAGE, draft, true)).toContain('value="publish"');
    const published = index.posts[0];
    expect(preparePost(PAGE, published, false)).not.toContain("confirm");
    expect(preparePost(PAGE, published, false)).not.toContain("/api/admin/blog");
    expect(preparePost(PAGE, published, true)).toContain('value="unpublish"');
    expect(preparePost(PAGE, published, true)).not.toContain("confirm");
  });

  it("renders the index with publish controls only for admins, escaped", () => {
    const pub = renderIndex(visiblePosts(index, false), false);
    expect(pub).not.toContain("new-draft");
    expect(pub).not.toContain("<form");
    expect(pub).toContain("Dek old-post &amp; more");
    const adm = renderIndex(visiblePosts(index, true), true);
    expect(adm).toContain("Draft");
    expect(adm).toContain('value="publish"');
  });

  it("lists posts as plain rows inside the site's header and footer, with the Draft mark for admins only", () => {
    const pub = renderIndex(visiblePosts(index, false), false);
    expect(pub).toContain('class="sb-head"');
    expect(pub).toContain('<a href="/blog/" aria-current="page">Blog</a>');
    expect(pub).toContain('<a href="/search">Search</a><a href="/docs">Docs</a><a href="/blog/" aria-current="page">Blog</a>');
    expect(pub.slice(0, pub.indexOf("</header>"))).not.toContain("/explore");
    expect(pub).toContain('<a href="/search">Search</a><a href="/explore">Explore</a>');
    expect(pub).toContain('class="sb-foot"');
    expect(pub).toContain('id="sb-logo"');
    expect(pub).not.toContain("card");
    expect(pub).not.toContain('class="bx-draft"');
    expect(pub).toContain('<time datetime="2026-10-02">October 2, 2026</time><span>Research</span>');
    expect(pub).toContain('<a href="/blog/old-post/">Title old-post</a>');
    expect(pub).not.toContain("<script");
    const adm = renderIndex(visiblePosts(index, true), true);
    expect(adm).toContain('<span class="bx-draft">Draft</span>');
    expect(adm).toContain("Admin view");
    expect(renderIndex([], false)).toContain("No posts yet.");
  });

  it("renders the 404 page with the site's header and footer and no script", () => {
    const html = renderNotFound();
    expect(html).toContain("<h1>Not found</h1>");
    expect(html).toContain('class="sb-head"');
    expect(html).toContain('class="sb-foot"');
    expect(html).toContain('content="noindex"');
    expect(html).not.toContain("<script");
  });

  it("lets a page run only the hashed outline script", () => {
    const csp = pageHeaders("text/html; charset=utf-8", false)["Content-Security-Policy"];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`script-src '${BLOG_SCRIPT_HASHES[0]}';`);
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
  });

  it("lists only published posts in the feed", () => {
    const feed = renderFeed(visiblePosts(index, true), "https://singlet.bio");
    expect(feed).toContain("https://singlet.bio/blog/old-post/");
    expect(feed).not.toContain("new-draft");
  });

  it("lists only published posts for the home page, newest first, with four fields", () => {
    const many: BlogIndex = {
      posts: [
        post("a", "published", "2026-10-01", { published_at: "2026-10-02T10:00:00Z" }),
        post("secret", "draft", "2026-12-01"),
        post("b", "published", "2026-11-01", { published_at: "2026-11-02T10:00:00Z" }),
        post("c", "published", "2026-11-10", { published_at: "2026-11-11T10:00:00Z" }),
        post("d", "published", "2026-11-20", { published_at: "2026-11-21T10:00:00Z" }),
      ],
    };
    const out = latestPublished(many, 3);
    expect(out.map((p) => p.slug)).toEqual(["d", "c", "b"]);
    expect(JSON.stringify(latestPublished(many, 10))).not.toContain("secret");
    expect(Object.keys(out[0]).sort()).toEqual(["date", "dek", "slug", "title"]);
    expect(latestPublished({ posts: [post("x", "draft", "2026-12-01")] })).toEqual([]);
  });
});
