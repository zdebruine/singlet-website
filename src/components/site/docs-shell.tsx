/**
 * The one frame of every docs page (/docs, /docs/mcp, /docs/search, /docs/processing, /docs/labels), in the clearing style of the
 * search and home pages (src/styles/docs.css on top of palette.css, finder.css, clearing-shared.css and clearing.css). The left
 * column, where the search page keeps its filters, lists every docs page and, under the current one, its sections and the anchors
 * inside the current section; it stays in place while the page scrolls. On a narrow screen the same list folds into one line
 * above the page. The legal pages use the same frame with a short contents list of their own (PlainDocPage).
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { DOCS_NAV, pageAnchors, type DocPage } from "@/lib/docs-nav";
import { cn } from "@/lib/utils";
import "@/styles/palette.css";
import "@/styles/finder.css";
import "@/styles/clearing-shared.css";
import "@/styles/clearing.css";
import "@/styles/docs.css";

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

/** The page around the two columns: the navbar, the clearing ground, the footer. */
function Clearing({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <div className="fx cl dx flex-1">
        <main>
          <div className="frame dx-body">{children}</div>
        </main>
      </div>
      <Footer />
    </div>
  );
}

/** The left column, and the same list folded above the page on a narrow screen. */
function Side({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <aside className="dx-side">
        <nav aria-label={label}>
          <p className="dx-side-h">{label}</p>
          {children}
        </nav>
      </aside>
      <details className="dx-menu">
        <summary>
          <span>Contents</span>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </summary>
        <nav aria-label={`${label} menu`}>{children}</nav>
      </details>
    </>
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
    <Clearing>
      <Side label="Docs">
        <DocsNav current={at} />
      </Side>
      <div className="dx-main">{children}</div>
    </Clearing>
  );
}

/** A page's title and the sentence under it. */
export function DocHead({ title, lede }: { title: string; lede?: ReactNode }) {
  return (
    <header className="dx-head">
      <h1>{title}</h1>
      {lede && <div className="dx-lede">{lede}</div>}
    </header>
  );
}

/** A topic page (search, processing, labels) inside the frame. */
export function DocsTopicPage({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <DocsFrame>
      <article className="dx-doc">
        <DocHead title={title} lede={lede} />
        {children}
      </article>
    </DocsFrame>
  );
}

/** A section of a docs page. */
export function TopicSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="dx-sec">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** An anchor inside a section: one field or one step. */
export function TopicPart({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div id={id} className="dx-part">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/** A page outside the docs (license, terms, privacy) in the same frame, with its own short contents list. */
export function PlainDocPage({ title, lede, contents, children }: { title: string; lede?: ReactNode; contents: { id: string; label: string }[]; children: ReactNode }) {
  return (
    <Clearing>
      <Side label={title}>
        <ul className="docs-nav">
          {contents.map((c) => (
            <li key={c.id}>
              <a href={`#${c.id}`}>{c.label}</a>
            </li>
          ))}
        </ul>
      </Side>
      <div className="dx-main">
        <article className="dx-doc">
          <DocHead title={title} lede={lede} />
          {children}
        </article>
      </div>
    </Clearing>
  );
}
