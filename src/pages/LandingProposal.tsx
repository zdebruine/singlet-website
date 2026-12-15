import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUp } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { AtlasField, CELLS_PER_DOT } from "@/components/landing/AtlasField";
import { Mark, type MarkName } from "@/components/Marks";
import { CopyField, LiveDot, useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { MCP_URL } from "@/lib/mcp-snippets";
import { CITATION } from "@/lib/site-facts";
import { CONTRASTS, HERO_ASKS, LEAD_SEARCH } from "@/lib/snapshot";
import "@/styles/home.css";

// PROPOSAL (UX review, 2026-12-15): the home page as a picture of the atlas. One line of promise and a box to ask in, beside a map
// of the atlas's cells (src/components/landing/AtlasField.tsx); four live numbers; where the cells can go, with the marks of the
// assistants and languages; the citation. Every number is the atlas's: live counts from /api/stats, the rest from the snapshots
// made at build time (src/lib/snapshot.ts). The search explorer is at /search, where a question from this page lands.

const toSearch = (q: string) => `/search?q=${encodeURIComponent(q)}`;
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : fmt(n));

const ASSISTANTS: { mark: MarkName; name: string }[] = [
  { mark: "claude", name: "Claude" },
  { mark: "openai", name: "ChatGPT" },
  { mark: "gemini", name: "Gemini" },
  { mark: "cursor", name: "Cursor" },
  { mark: "copilot", name: "Copilot" },
];
const LANGUAGES: { mark: MarkName; name: string }[] = [
  { mark: "python", name: "Python" },
  { mark: "r", name: "R" },
];

function Ask() {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const go = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(toSearch(q.trim()));
  };
  return (
    <form onSubmit={go} className="hp-ask">
      <label htmlFor="ask" className="sr-only">
        Describe the cells you need
      </label>
      <textarea
        id="ask"
        rows={2}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) go(e);
        }}
        placeholder="Describe the cells you need"
      />
      <button type="submit" aria-label="Search" disabled={!q.trim()}>
        <ArrowUp size={18} />
      </button>
    </form>
  );
}

/** Two sides of a question, as the connector answers it: cells and studies on each side. */
function Answer() {
  const c = CONTRASTS[0];
  if (!c) return null;
  const [left, right] = c.name.split(" and ");
  const what = c.a.q.startsWith(left) ? c.a.q.slice(left.length).trim() : c.a.q;
  const max = Math.max(c.a.cells, c.b.cells);
  const sides: [string, typeof c.a][] = [
    [left, c.a],
    [right ?? "", c.b],
  ];
  return (
    <div className="hp-chat" aria-label="An example answer">
      <div className="hp-chat-bar" aria-hidden="true">
        <i />
        <i />
        <i />
        <span>your assistant, with singlet.bio connected</span>
      </div>
      <p className="hp-you">
        Compare {c.name} {what}.
      </p>
      <div className="hp-tool">
        <span className="hp-tool-name">singlet.bio · find_cells</span>
        {sides.map(([name, s]) => (
          <div key={name} className="hp-side">
            <span className="hp-side-name">{name}</span>
            <span className="hp-side-bar">
              <b style={{ width: `${(100 * s.cells) / max}%` }} />
            </span>
            <span className="hp-side-n">
              {fmt(s.cells)} cells <i>{fmt(s.studies)} studies</i>
            </span>
          </div>
        ))}
      </div>
      <Link to={toSearch(what)} className="hp-chat-link">
        See {what} <ArrowRight size={14} />
      </Link>
    </div>
  );
}

const LandingProposal = () => {
  usePageMeta({ path: "/" });
  const stats = useCorpusStats();
  return (
    <div className="hp min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1">
        {/* the promise, the box, and the atlas as a map of its cells */}
        <section className="hp-hero">
          <div className="container-site hp-hero-grid">
            <div className="hp-hero-copy">
              <p className="hp-eyebrow">An open atlas of single-cell RNA-seq</p>
              <h1>Ask for cells.</h1>
              <p className="hp-sub">Every public single-cell study, reprocessed one way and labelled the same way. Describe the cells you need and take exactly those.</p>
              <Ask />
              <ul className="hp-try" aria-label="Questions to try">
                {HERO_ASKS.slice(0, 3).map((x) => (
                  <li key={x}>
                    <Link to={toSearch(x)} className="hp-try-q">
                      {x}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <figure className="hp-map">
              <AtlasField className="hp-field" />
              <figcaption>
                <span>
                  <i className="hp-dot" /> one dot is {fmt(CELLS_PER_DOT)} cells
                </span>
                <Link to={toSearch(LEAD_SEARCH.q)}>
                  <i className="hp-dot lit" /> lit: {LEAD_SEARCH.q}, {big(LEAD_SEARCH.cells)} cells from {fmt(LEAD_SEARCH.studies)} studies
                </Link>
              </figcaption>
            </figure>
          </div>
        </section>

        {/* the atlas today */}
        <section className="hp-stats" aria-label="The atlas today">
          <div className="container-site">
            <dl className="hp-stats-row">
              <div>
                <dt>cells</dt>
                <dd>
                  {stats ? big(stats.cells_in_files) : "–"}
                  <LiveDot className="hp-live" />
                </dd>
              </div>
              <div>
                <dt>studies</dt>
                <dd>{stats ? fmt(stats.studies_with_files) : "–"}</dd>
              </div>
              <div>
                <dt>samples</dt>
                <dd>{stats ? fmt(stats.samples_in_files) : "–"}</dd>
              </div>
              <div>
                <dt>pipeline, for every study</dt>
                <dd>1</dd>
              </div>
            </dl>
            <ol className="hp-chain" aria-label="How every study is made">
              <li>
                <Link to="/docs/processing">raw reads from SRA</Link>
              </li>
              <li>
                <Link to="/docs/processing">one pipeline, one reference</Link>
              </li>
              <li>
                <Link to="/docs/processing#qc">the same quality checks</Link>
              </li>
              <li>
                <Link to="/docs/labels">labels called from the cells</Link>
              </li>
              <li>
                <Link to="/benchmarking">benchmarked</Link>
              </li>
            </ol>
          </div>
        </section>

        {/* where the cells go */}
        <section id="get-started" className="hp-take scroll-mt-20">
          <div className="container-site hp-take-grid">
            <div>
              <h2>Take them where you work.</h2>
              <p className="hp-lede">Connect your AI assistant once, or load cells in Python and R.</p>
              <ul className="hp-logos" aria-label="Works with">
                {ASSISTANTS.map((a) => (
                  <li key={a.name}>
                    <Mark name={a.mark} size={26} aria-hidden="true" />
                    <span>{a.name}</span>
                  </li>
                ))}
                <li className="hp-logos-gap" aria-hidden="true" />
                {LANGUAGES.map((a) => (
                  <li key={a.name}>
                    <Mark name={a.mark} size={26} aria-hidden="true" />
                    <span>{a.name}</span>
                  </li>
                ))}
              </ul>
              <div className="hp-copies">
                <CopyField value={MCP_URL} label="the connector address" />
                <CopyField value="pip install singlet" label="the Python install line" />
              </div>
              <p className="hp-links">
                <Link to="/docs/mcp" className="lp-link">
                  Connect an assistant <ArrowRight size={15} />
                </Link>
                <Link to="/docs#install" className="lp-link">
                  Python and R <ArrowRight size={15} />
                </Link>
                <Link to="/search" className="lp-link">
                  Browse the atlas <ArrowRight size={15} />
                </Link>
              </p>
            </div>
            <Answer />
          </div>
        </section>

        {/* who */}
        <section id="cite" className="hp-cite scroll-mt-20">
          <div className="container-site hp-cite-grid">
            <p>Built in the open by the DeBruine Lab at Grand Valley State University. Data CC0, code MIT.</p>
            <p className="hp-citation">{CITATION(2026)}</p>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default LandingProposal;
