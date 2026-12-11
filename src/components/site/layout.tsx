/** The page frame shared by Start, Data and AI-ready: a header, then rows with the topic on the left and its content on the right. */
import type { ReactNode } from "react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { cn } from "@/lib/utils";

export function SitePage({ eyebrow, title, lede, children }: { eyebrow?: string; title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        <header className="container-site max-w-[1100px] pb-4 pt-14 md:pt-20">
          {eyebrow && <span className="site-eyebrow mb-5">{eyebrow}</span>}
          <h1 className="site-h1 max-w-[820px]">{title}</h1>
          {lede && <div className="lp-lede mt-4 max-w-[680px]">{lede}</div>}
        </header>
        <div className="container-site max-w-[1100px] pb-24">{children}</div>
      </main>
      <Footer />
    </div>
  );
}

/** One row: the topic (with an optional step number) on the left, the content on the right. */
export function Row({ id, step, title, children, first }: { id?: string; step?: number; title: string; children: ReactNode; first?: boolean }) {
  return (
    <section id={id} aria-label={title} className={cn("grid gap-6 py-10 md:grid-cols-[minmax(0,0.36fr)_minmax(0,1fr)] md:gap-10 scroll-mt-16", !first && "border-t site-hair")}>
      <div>
        {step != null && <span className="block font-mono text-[13px] lp-accent">{step}</span>}
        <h2 className="site-rowhead">{title}</h2>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
