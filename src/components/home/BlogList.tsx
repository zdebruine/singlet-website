import { useEffect, useRef, useState } from "react";

interface Post {
  title: string;
  dek: string;
  date: string;
  slug: string;
}

const day = (iso: string) => {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
};

/** The newest published blog posts. Asked for once the row nears the screen, so the first screen never waits on it; nothing is drawn when there are none or the request fails. */
export function BlogList() {
  const [posts, setPosts] = useState<Post[]>([]);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = end.current;
    if (!el) return;
    let live = true;
    const go = () => {
      fetch("/api/blog/latest")
        .then((r) => (r.ok ? r.json() : { posts: [] }))
        .then((d: { posts?: Post[] }) => live && Array.isArray(d.posts) && setPosts(d.posts.slice(0, 3)))
        .catch(() => undefined);
    };
    if (typeof IntersectionObserver === "undefined") {
      go();
      return () => void (live = false);
    }
    const io = new IntersectionObserver(
      (e) => {
        if (e.some((x) => x.isIntersecting)) {
          io.disconnect();
          go();
        }
      },
      { rootMargin: "1200px 0px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, []);

  if (!posts.length) return <div ref={end} aria-hidden="true" />;
  return (
    <section className="hm-blog" aria-labelledby="blog-h">
      <div className="frame">
        <h2 id="blog-h">Blog</h2>
        <ul>
          {posts.map((p) => (
            <li key={p.slug}>
              <a href={`/blog/${p.slug}/`}>
                {/* the post's own share image */}
                <img src={`/blog/${p.slug}/og.png`} alt="" width={1200} height={630} loading="lazy" decoding="async" />
                <time dateTime={p.date}>{day(p.date)}</time>
                <b>{p.title}</b>
                <span>{p.dek}</span>
              </a>
            </li>
          ))}
        </ul>
        <a href="/blog/" className="u hm-blog-all">
          All posts
        </a>
      </div>
    </section>
  );
}
