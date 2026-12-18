import { useCallback, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Clearing } from "@/components/find/Clearing";
import { Copy, fmt } from "@/components/find/parts";
import { useCorpusStats } from "@/components/site/kit";
import { MCP_URL } from "@/lib/mcp-snippets";
import { CITATION } from "@/lib/site-facts";
import { millions } from "../../functions/_shared/home-totals";
import "@/styles/palette.css";
import "@/styles/finder.css";
import "@/styles/clearing-shared.css";
import "@/styles/clearing.css";
import "@/styles/home.css";

// The home page is the search page before anything is asked: the same field alone in its band (src/components/find/Clearing.tsx),
// which changes nothing while you type and hands the description to /search on Return. Under it, what a first visit needs and no
// more: the atlas in three live numbers (/api/stats), the ways in, and the license with the citation.

/** The fields whose value names the field finishes, as on the search page. */
const VOCAB_FIELDS = ["cell_type", "tissue", "disease", "organism", "sex", "assay", "sample_source", "development_stage", "cell_line"];
const EXTRA_WORDS = ["human", "mouse", "healthy", "donors", "patients", "without", "excluding", "versus", "compared"];

/** A touch keyboard has no Tab or arrow key to take a finished word with, so the field offers none there. */
const touchOnly = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
const NO_WORDS: readonly string[] = [];

type SnapFields = Record<string, { label: string; cells: number }[]>;

/** The words the field finishes, from the atlas snapshot made at build time; fetched the first time the field is used. */
function useVocab(): [readonly string[], () => void] {
  const [vocab, setVocab] = useState<readonly string[]>(EXTRA_WORDS);
  const [asked, setAsked] = useState(false);
  const load = useCallback(() => {
    if (asked || touchOnly()) return;
    setAsked(true);
    void import("@/generated/atlas-snapshot.json").then((m) => {
      const fields = ((m.default ?? m) as unknown as { fields: SnapFields }).fields;
      const seen = new Map<string, number>();
      for (const f of VOCAB_FIELDS)
        for (const v of fields[f] ?? []) {
          const k = v.label?.trim();
          if (k && k !== "unknown" && (seen.get(k) ?? -1) < v.cells) seen.set(k, v.cells);
        }
      setVocab([...EXTRA_WORDS, ...[...seen.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)]);
    });
  }, [asked]);
  return [vocab, load];
}

function Row({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="hm-row" aria-labelledby={`${id ?? title}-h`}>
      <h2 id={`${id ?? title}-h`}>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

const Home = () => {
  const nav = useNavigate();
  const stats = useCorpusStats();
  const [text, setText] = useState("");
  const [vocab, loadVocab] = useVocab();
  const submit = () => {
    const q = text.trim();
    if (q) nav(`/search?q=${encodeURIComponent(q)}`);
  };
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <div className="fx cl hm flex-1">
        <main>
          <section className="band empty" aria-label="Describe the cells" onFocus={loadVocab}>
            <div className="frame">
              <h1>Public human single-cell studies from GEO, reprocessed and labeled with one pipeline.</h1>
              <Clearing value={text} asked="" onChange={setText} onSubmit={submit} vocab={touchOnly() ? NO_WORDS : vocab} label="Describe the cells you need" big />
              <div className="under">
                <p className="hm-key">Press Return to search.</p>
                <button type="button" className="hm-go lnk" onClick={submit} disabled={!text.trim()}>
                  Search
                </button>
              </div>
            </div>
          </section>

          <div className="frame hm-body">
            <Row id="atlas" title="The atlas today">
              <dl className="hm-stats">
                <div>
                  <dd>{stats ? millions(stats.cells_in_files) : "–"}</dd>
                  <dt>cells</dt>
                </div>
                <div>
                  <dd>{stats ? fmt(stats.studies_with_files) : "–"}</dd>
                  <dt>studies</dt>
                </div>
                <div>
                  <dd>{stats ? fmt(stats.samples_in_files) : "–"}</dd>
                  <dt>samples</dt>
                </div>
              </dl>
              <p className="hm-note">Counted live. Search reads an index rebuilt daily, so its totals can trail these.</p>
            </Row>

            <Row id="get-started" title="Ways in">
              <ul className="hm-ways">
                <li>
                  <Link to="/search" className="u">
                    Search
                  </Link>
                  <span>Count any cells, then download them as files.</span>
                </li>
                <li>
                  <Link to="/explore" className="u">
                    Explore
                  </Link>
                  <span>One study's data, drawn in the browser.</span>
                </li>
                <li>
                  <Link to="/docs/mcp" className="u">
                    Claude connector
                  </Link>
                  <span>
                    Add <code>{MCP_URL}</code>
                    <Copy text={MCP_URL} /> to Claude, ChatGPT or Codex.
                  </span>
                </li>
                <li>
                  <Link to="/docs#install" className="u">
                    Python and R
                  </Link>
                  <span>
                    <code>pip install singlet</code>
                    <Copy text="pip install singlet" />
                  </span>
                </li>
                <li>
                  <Link to="/docs" className="u">
                    Docs
                  </Link>
                  <span>How every study is processed, checked and labeled.</span>
                </li>
                <li>
                  <Link to="/blog/" reloadDocument className="u">
                    Blog
                  </Link>
                  <span>Notes on the methods and the data.</span>
                </li>
              </ul>
            </Row>

            <Row id="cite" title="License and citation">
              <p>
                All data is released under{" "}
                <Link to="/data-license" className="u">
                  CC0
                </Link>
                . The code is MIT.
              </p>
              <p className="hm-citation">{CITATION(2026)}</p>
            </Row>
          </div>
        </main>
      </div>
      <Footer />
    </div>
  );
};

export default Home;
