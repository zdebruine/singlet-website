/**
 * GET /api/blog/latest: the newest published posts for the home page, as { posts: [{ title, dek, date, slug }] }.
 * Reads the same private index.json as /blog/ and passes it through latestPublished, which drops drafts and every other
 * field. No identity is read, so an admin session never widens it. Read-only; cached for a short time.
 */
import { latestPublished, readIndex, type BlogEnv } from "../../_shared/blog";
import { CORS_HEADERS } from "../../_shared/cors";

const LIMIT = 3;

export const onRequestGet: PagesFunction<BlogEnv> = async ({ env }) => {
  if (!env.BLOG) return new Response(JSON.stringify({ posts: [] }), { headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } });
  try {
    const posts = latestPublished(await readIndex(env.BLOG), LIMIT);
    return new Response(JSON.stringify({ posts }), { headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60, s-maxage=300" } });
  } catch {
    return new Response(JSON.stringify({ posts: [] }), { status: 502, headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } });
  }
};
