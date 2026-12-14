import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUp } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { usePageMeta } from "@/hooks/usePageMeta";
import { CITATION } from "@/lib/site-facts";

// MOCKUP (UX review, 2026-12-14): a calm home page in front of the search page. One promise, one box, three examples; then what a
// question gives back, where the cells can go, and why they can be compared. The atlas explorer moves to /search, where a question
// from this box lands. Numbers are the live atlas's on 2026-12-14.

const EXAMPLES = ["T cells in lung from people with idiopathic pulmonary fibrosis", "hepatocytes from the human liver", "microglia in Alzheimer disease brain"];

const toSearch = (q: string) => `/search?q=${encodeURIComponent(q)}`;

function Ask() {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const go = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(toSearch(q.trim()));
  };
  return (
    <form onSubmit={go} className="mx-auto mt-10 w-full max-w-[760px]">
      <label htmlFor="ask" className="sr-only">
        Describe the cells you need
      </label>
      <div className="flex items-end gap-3 rounded-[14px] border border-[var(--hair2,var(--border))] bg-background px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] focus-within:border-[var(--primary)]">
        <textarea
          id="ask"
          rows={2}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) go(e);
          }}
          placeholder="Describe the cells you need"
          className="flex-1 resize-none bg-transparent text-[18px] leading-[1.5] text-foreground placeholder:text-muted-foreground outline-none"
        />
        <button type="submit" aria-label="Search" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40" disabled={!q.trim()}>
          <ArrowUp size={18} />
        </button>
      </div>
      <p className="mt-5 flex flex-wrap items-baseline justify-center gap-x-5 gap-y-2 text-[15px] text-muted-foreground">
        <span>Try</span>
        {EXAMPLES.map((x) => (
          <Link key={x} to={toSearch(x)} className="lp-ask">
            {x}
          </Link>
        ))}
      </p>
    </form>
  );
}

/** One way to take cells: a heading, two sentences, one line of what to type, one link. */
function Way({ title, children, code, to, link }: { title: string; children: string; code: string[]; to: string; link: string }) {
  return (
    <div>
      <h3 className="text-[19px] font-semibold text-foreground">{title}</h3>
      <p className="mt-2 text-[15.5px] leading-[1.6] text-muted-foreground">{children}</p>
      <pre className="mt-4 overflow-x-auto rounded-[8px] bg-[var(--bar-track)] px-4 py-3 font-mono text-[13px] leading-[1.7] text-foreground" tabIndex={0}>
        {code.join("\n")}
      </pre>
      <Link to={to} className="lp-link mt-3 text-[15px]">
        {link} <ArrowRight size={15} />
      </Link>
    </div>
  );
}

function Fact({ title, children, to, link }: { title: string; children: string; to: string; link: string }) {
  return (
    <div>
      <h3 className="text-[17px] font-semibold text-foreground">{title}</h3>
      <p className="mt-1.5 text-[15.5px] leading-[1.6] text-muted-foreground">
        {children}{" "}
        <Link to={to} className="lp-link">
          {link}
        </Link>
      </p>
    </div>
  );
}

const LandingProposal = () => {
  usePageMeta({ path: "/" });
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        {/* the promise and the box */}
        <section className="container-site flex min-h-[calc(100svh-64px)] flex-col items-center justify-center pb-16 pt-10 text-center">
          <h1 className="font-display max-w-[860px] text-[34px] font-bold leading-[1.12] tracking-tightest text-foreground md:text-[48px]">The cells you need, from every public single-cell study.</h1>
          <p className="mt-5 max-w-[680px] text-[18px] leading-[1.6] text-muted-foreground md:text-[19px]">
            Describe them in plain words. singlet.bio searches 130 million cells from 2,795 GEO studies, reprocessed from raw reads one way and labelled the same way, and hands you exactly those cells.
          </p>
          <Ask />
          <p className="mt-10 text-[14px] text-muted-foreground">
            Free to use · data CC0 · no account needed to search or download ·{" "}
            <Link to="/search" className="lp-link">
              Browse the atlas by field
            </Link>
          </p>
        </section>

        {/* what a question gives back */}
        <section className="border-t border-[var(--hair,var(--border))] bg-[var(--bar-track)]/40">
          <div className="container-site grid gap-10 py-20 md:grid-cols-[1fr_1.15fr] md:gap-16">
            <div>
              <h2 className="font-display text-[26px] font-bold leading-tight text-foreground md:text-[30px]">An answer you can check</h2>
              <p className="mt-4 text-[16px] leading-[1.65] text-muted-foreground">
                The page says how it read your words, how many cells match and which studies they come from. Narrow by any field before you take them: every cell carries its cell type, sex and ancestry, called from its own reads, and its sample&apos;s tissue, disease, age and treatment from GEO.
              </p>
            </div>
            <div className="text-[15px]">
              <p className="text-muted-foreground">
                <span className="text-foreground">“T cells in lung from people with idiopathic pulmonary fibrosis”</span>
              </p>
              <p className="mt-2 text-[14px] text-muted-foreground">Read as cell type T cell · tissue lung · disease idiopathic pulmonary fibrosis</p>
              <p className="mt-5 flex items-baseline gap-3">
                <span className="font-display text-[40px] font-bold leading-none text-foreground">29,970</span>
                <span className="text-muted-foreground">cells · 72 samples · 6 studies</span>
              </p>
              <ul className="mt-6 divide-y divide-[var(--hair,var(--border))] border-y border-[var(--hair,var(--border))]">
                {[
                  ["GSE136831", "IPF Cell Atlas", "11k"],
                  ["GSE135893", "Profibrotic roles of distinct epithelial and mesenchymal lineages in pulmonary fibrosis", "7.1k"],
                ].map(([gse, title, n]) => (
                  <li key={gse} className="flex items-baseline gap-4 py-3">
                    <Link to={`/study/${gse}`} className="w-[92px] shrink-0 font-mono text-[13px] text-foreground underline underline-offset-2">
                      {gse}
                    </Link>
                    <span className="flex-1 text-foreground">{title}</span>
                    <span className="tabular-nums text-muted-foreground">{n}</span>
                  </li>
                ))}
                <li className="py-3 text-muted-foreground">and 4 more studies</li>
              </ul>
              <Link to={toSearch(EXAMPLES[0])} className="lp-link mt-4 text-[15px]">
                Open this answer <ArrowRight size={15} />
              </Link>
            </div>
          </div>
        </section>

        {/* where the cells go */}
        <section id="get-started" className="container-site scroll-mt-20 py-20">
          <h2 className="font-display text-[26px] font-bold leading-tight text-foreground md:text-[30px]">Take them where you work</h2>
          <p className="mt-3 max-w-[640px] text-[16px] leading-[1.6] text-muted-foreground">The same cells, the same labels, three ways.</p>
          <div className="mt-10 grid gap-12 md:grid-cols-3 md:gap-10">
            <Way title="In your AI assistant" code={["https://singlet.bio/mcp"]} to="/docs/mcp" link="Set up the connector">
              Add the connector to Claude, ChatGPT, Cursor or Codex, then ask for cells in your own words. Your assistant searches, checks and loads them.
            </Way>
            <Way title="In Python or R" code={["pip install singlet", 'adata = singlet.load("GSE138867")']} to="/docs#install" link="Install the packages">
              Load a study, a sample or just the matching cells as AnnData, or as SingleCellExperiment or Seurat in R.
            </Way>
            <Way title="As files" code={["singlet_cells.zip", "  matrix · cells · labels"]} to="/search" link="Search and download">
              Download up to 100,000 cells as one zip that Scanpy and Seurat open, with every label for every cell.
            </Way>
          </div>
        </section>

        {/* why they compare */}
        <section className="border-t border-[var(--hair,var(--border))]">
          <div className="container-site grid gap-10 py-20 md:grid-cols-[1fr_2fr] md:gap-16">
            <h2 className="font-display text-[26px] font-bold leading-tight text-foreground md:text-[30px]">Cells from different studies you can put side by side</h2>
            <div className="grid gap-8 sm:grid-cols-2">
              <Fact title="One pipeline, from raw reads" to="/docs/processing" link="How the data is made">
                Every study is reprocessed from its reads in SRA with the same steps and reference, not taken from the authors&apos; matrices.
              </Fact>
              <Fact title="The same checks for every cell" to="/docs/processing#qc" link="Quality checks">
                Empty droplets and failed samples are left out before anything is counted or offered.
              </Fact>
              <Fact title="Labels called from the cells" to="/benchmarking" link="Benchmarks">
                Cell type, chromosomal sex and genetic ancestry come from each cell&apos;s expression, and are measured against independent labels.
              </Fact>
              <Fact title="Every label says where it came from" to="/docs/labels" link="Labels">
                Each field says whether it was read from the cells or from the study&apos;s GEO record, and what a missing value means.
              </Fact>
            </div>
          </div>
        </section>

        {/* who */}
        <section id="cite" className="scroll-mt-20 border-t border-[var(--hair,var(--border))]">
          <div className="container-site py-16">
            <p className="max-w-[720px] text-[15.5px] leading-[1.65] text-muted-foreground">
              singlet.bio is built and maintained by the DeBruine Lab at Grand Valley State University. Data are CC0 and code is MIT. To cite it:
            </p>
            <p className="mt-3 max-w-[720px] font-mono text-[13px] leading-[1.7] text-foreground">{CITATION(2026)}</p>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default LandingProposal;
