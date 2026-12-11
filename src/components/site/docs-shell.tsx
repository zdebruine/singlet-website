/** The frame of the topic pages under /docs (search, processing, labels), in the style of /docs/mcp. */
import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/Logo";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

/** The three pages behind the home page's three reasons, in order. Docs lists them too. */
export const DOC_TOPICS = [
  { to: "/docs/search", label: "How search works" },
  { to: "/docs/processing", label: "How the data is processed" },
  { to: "/docs/labels", label: "Labels and how we measure them" },
] as const;

export function DocsTopicPage({ crumb, title, lede, children }: { crumb: string; title: string; lede: ReactNode; children: ReactNode }) {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, [hash]);
  const others = DOC_TOPICS.filter((d) => d.to !== pathname);
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="container-site flex-1 py-10 md:py-14">
        <article className="prose-doc max-w-[760px]">
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
            <Link to="/docs" className="hover:underline">
              Docs
            </Link>{" "}
            / {crumb}
          </p>
          <Logo variant="mark" height={28} link={false} className="docs-brand-mark mb-4" />
          <h1 className="text-[36px] md:text-[42px] mb-3">{title}</h1>
          <div className="text-lg text-muted-foreground mb-10">{lede}</div>
          {children}
          <nav aria-label="More docs" className="mt-12 pt-6 border-t border-border flex flex-wrap gap-x-8 gap-y-2 text-[14px]">
            {others.map((d) => (
              <Link key={d.to} to={d.to} className="inline-flex items-center gap-1">
                {d.label} <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ))}
          </nav>
        </article>
      </main>
      <Footer />
    </div>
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
