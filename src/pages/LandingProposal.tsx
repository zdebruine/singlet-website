import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUp, ChevronDown, Download } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { AtlasRings } from "@/components/landing/AtlasRings";
import { Mark, type MarkName } from "@/components/Marks";
import { CopyField, LiveDot, useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { MCP_URL } from "@/lib/mcp-snippets";
import { CITATION } from "@/lib/site-facts";
import { HERO_ASKS } from "@/lib/snapshot";
import "@/styles/home.css";

// PROPOSAL (UX review, 2026-12-15): the home page in two screens. The first: one line of promise and a box to ask in, beside the atlas
// by every label it publishes (src/components/landing/AtlasRings.tsx), where clicking values writes the question. The second: the
// atlas in three numbers, how every study is made, where the cells go (the marks of the assistants and languages) and the citation.
// Every number is the atlas's: live counts from /api/stats, the rest from the snapshots made at build time. A question lands on /search.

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

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function Ask({ q, setQ, wrote }: { q: string; setQ: (q: string) => void; wrote: number }) {
  const nav = useNavigate();
  const go = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(toSearch(q.trim()));
  };
  return (
    <form onSubmit={go} className="hp-ask" key={wrote} data-wrote={wrote > 0 || undefined}>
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

/** Children marked .rv fade in as they scroll into view (at once with reduced motion or without an observer). */
function useReveal() {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const els = [...root.querySelectorAll<HTMLElement>(".rv")];
    if (reduced() || typeof IntersectionObserver === "undefined") {
      els.forEach((e) => e.classList.add("in"));
      return;
    }
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { threshold: 0, rootMargin: "0px 0px -8% 0px" }
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
  return ref;
}

/** A number that counts up once it is seen. */
function CountUp({ value, show }: { value: number; show: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || typeof IntersectionObserver === "undefined" || typeof requestAnimationFrame === "undefined") return;
    let raf = 0;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / 1100);
        setN(value * (1 - Math.pow(1 - t, 4)));
        if (t < 1) raf = requestAnimationFrame(step);
        else setN(null);
      };
      setN(0);
      raf = requestAnimationFrame(step);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value]);
  return <span ref={ref}>{show(n ?? value)}</span>;
}

function Way({ i, title, marks, children }: { i: number; title: string; marks: ReactNode; children: ReactNode }) {
  return (
    <div className="hp-way rv" style={{ ["--i" as string]: i }}>
      <div className="hp-way-marks" aria-hidden="true">
        {marks}
      </div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

const LandingProposal = () => {
  usePageMeta({ path: "/" });
  const stats = useCorpusStats();
  const [q, setQ] = useState("");
  const [wrote, setWrote] = useState(0);
  const lastWritten = useRef("");
  // the figure writes its pins into the box, unless the visitor has typed something of their own
  const onQuestion = useCallback(
    (text: string) => {
      setQ((cur) => {
        if (cur.trim() && cur !== lastWritten.current) return cur;
        lastWritten.current = text;
        return text;
      });
      if (text) setWrote((w) => w + 1);
    },
    []
  );
  const second = useReveal();
  // the two screens snap gently into place
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("hp-snap");
    return () => html.classList.remove("hp-snap");
  }, []);
  return (
    <div className="hp min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1">
        {/* the first screen: the promise, the box, and the atlas by every label */}
        <section className="hp-hero">
          <div className="container-site hp-hero-grid">
            <div className="hp-hero-copy">
              <p className="hp-eyebrow">An open atlas of single-cell RNA-seq</p>
              <h1>Ask for cells.</h1>
              <p className="hp-sub">Every public single-cell study, reprocessed one way and labelled the same way. Describe the cells you need, or pick them in the rings.</p>
              <Ask q={q} setQ={setQ} wrote={wrote} />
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
            <figure className="hp-fig">
              <AtlasRings onQuestion={onQuestion} />
            </figure>
          </div>
          <a href="#more" className="hp-cue" aria-label="More about the atlas">
            <ChevronDown size={20} />
          </a>
        </section>

        {/* the second screen: the atlas in numbers, how it is made, where the cells go, how to cite it */}
        <section id="more" className="hp-two" ref={second}>
          <div className="container-site hp-two-in">
            <div id="atlas" className="hp-stats rv" aria-label="The atlas today">
              <dl className="hp-stats-row">
                <div>
                  <dt>cells</dt>
                  <dd>
                    {stats ? <CountUp value={stats.cells_in_files} show={big} /> : "–"}
                    <LiveDot className="hp-live" />
                  </dd>
                </div>
                <div>
                  <dt>studies</dt>
                  <dd>{stats ? <CountUp value={stats.studies_with_files} show={fmt} /> : "–"}</dd>
                </div>
                <div>
                  <dt>samples</dt>
                  <dd>{stats ? <CountUp value={stats.samples_in_files} show={fmt} /> : "–"}</dd>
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

            <div id="get-started" className="hp-take scroll-mt-20">
              <h2 className="rv">Take them where you work.</h2>
              <div className="hp-ways">
                <Way
                  i={0}
                  title="Your AI assistant"
                  marks={ASSISTANTS.map((a) => (
                    <span key={a.name} title={a.name}>
                      <Mark name={a.mark} size={22} />
                    </span>
                  ))}
                >
                  <CopyField value={MCP_URL} label="the connector address" />
                  <Link to="/docs/mcp" className="lp-link">
                    Connect <ArrowRight size={15} />
                  </Link>
                </Way>
                <Way
                  i={1}
                  title="Python and R"
                  marks={LANGUAGES.map((a) => (
                    <span key={a.name} title={a.name}>
                      <Mark name={a.mark} size={22} />
                    </span>
                  ))}
                >
                  <CopyField value="pip install singlet" label="the Python install line" />
                  <Link to="/docs#install" className="lp-link">
                    Load cells <ArrowRight size={15} />
                  </Link>
                </Way>
                <Way i={2} title="Your browser" marks={<Download size={22} />}>
                  <p className="hp-way-p">Count any cells, then download them as files.</p>
                  <Link to="/search" className="lp-link">
                    Search the atlas <ArrowRight size={15} />
                  </Link>
                </Way>
              </div>
              <ul className="sr-only" aria-label="Works with">
                {[...ASSISTANTS, ...LANGUAGES].map((a) => (
                  <li key={a.name}>{a.name}</li>
                ))}
              </ul>
            </div>

            <div id="cite" className="hp-cite rv">
              <p className="hp-cite-h">Cite</p>
              <p className="hp-citation">{CITATION(2026)}</p>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default LandingProposal;
