/**
 * The one frame of every docs page (/docs, /docs/mcp, /docs/search, /docs/processing, /docs/labels): a sidebar that stays in
 * place, listing every page and, under the current one, its sections and the anchors inside them. The current page and
 * section are marked. On narrow screens the same list folds into a menu above the page.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Logo } from "@/components/Logo";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { DOCS_NAV, pageAnchors, type DocPage } from "@/lib/docs-nav";
import { cn } from "@/lib/utils";

/** The anchor the reader is at: the hash on arrival, then the last section whose top has scrolled past the navbar. */
function useCurrentAnchor(pathname: string, fixed?: string): string | undefined {
  const { hash } = useLocation();
  const [cur, setCur] = useState<string | undefined>(() => decodeURIComponent(hash.slice(1)) || undefined);
  useEffect(() => {
    const h = decodeURIComponent(hash.slice(1));
    if (h) setCur(h);
  }, [hash]);
  useEffect(() => {
    if (fixed) return;
    const ids = pageAnchors(pathname);
    let raf = 0;
    const read = () => {
      raf = 0;
      let at: string | undefined;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 120) at = id;
      }
      if (at) setCur(at);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [pathname, fixed]);
  return fixed ?? cur;
}

function href(page: DocPage, id: string, here: boolean) {
  return here ? `#${id}` : `${page.to}#${id}`;
}

/** Every docs page; the current one opens to its sections, and the anchors inside the current section. */
export function DocsNav({ current }: { current?: string }) {
  const { pathname } = useLocation();
  return (
    <ul className="docs-nav">
      {DOCS_NAV.map((page) => {
        const here = page.to === pathname;
        const open = here ? page.sections.find((s) => s.id === current || s.sub?.some((x) => x.id === current)) : undefined;
        return (
          <li key={page.to}>
            <Link to={page.to} aria-current={here ? "page" : undefined} className={cn("docs-nav-page", here && "on")}>
              {page.label}
            </Link>
            {here && (
              <ul>
                {page.sections.map((s) => (
                  <li key={s.id}>
                    <a href={href(page, s.id, here)} aria-current={s.id === current ? "location" : undefined} className={cn(s === open && "on")}>
                      {s.label}
                    </a>
                    {s.sub && (s === open || pathname === "/docs/labels") && (
                      <ul>
                        {s.sub.map((x) => (
                          <li key={x.id}>
                            <a href={href(page, x.id, here)} aria-current={x.id === current ? "location" : undefined} className={cn(x.id === current && "on")}>
                              {x.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The frame. `current` fixes the marked section (/docs shows one section at a time and passes the one it shows); other pages
 * mark the section in view. A hash on arrival scrolls to its anchor and opens it if it is a folded section.
 */
export function DocsFrame({ current, children }: { current?: string; children: ReactNode }) {
  const { pathname, hash } = useLocation();
  const at = useCurrentAnchor(pathname, current);
  useEffect(() => {
    if (!hash || pathname === "/docs") return;
    const t = setTimeout(() => {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el instanceof HTMLDetailsElement) el.open = true;
      el?.scrollIntoView({ block: "start" });
    }, 60);
    return () => clearTimeout(t);
  }, [hash, pathname]);
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="container-site flex-1 py-10 md:py-14">
        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[230px_minmax(0,1fr)] gap-10 xl:gap-16">
          <aside className="hidden lg:block">
            <nav aria-label="Docs" className="docs-side">
              <DocsNav current={at} />
            </nav>
          </aside>
          <div className="min-w-0">
            <details className="docs-menu lg:hidden">
              <summary>Docs menu</summary>
              <nav aria-label="Docs menu">
                <DocsNav current={at} />
              </nav>
            </details>
            {children}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

/** A topic page (search, processing, labels) inside the frame. */
export function DocsTopicPage({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <DocsFrame>
      <article className="prose-doc max-w-[760px]">
        <Logo variant="mark" height={28} link={false} className="docs-brand-mark mb-4" />
        <h1 className="text-[36px] md:text-[42px] mb-3">{title}</h1>
        <div className="text-lg text-muted-foreground mb-10">{lede}</div>
        {children}
      </article>
    </DocsFrame>
  );
}

/** A section of a topic page. */
export function TopicSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="mb-12 scroll-mt-20">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** An anchor inside a section: one field or one step. */
export function TopicPart({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div id={id} className="scroll-mt-20 mb-8">
      <h3>{title}</h3>
      {children}
    </div>
  );
}
