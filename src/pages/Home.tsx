import { lazy, useCallback, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Mark, type MarkName } from "@/components/Marks";
import { Clearing } from "@/components/find/Clearing";
import { Copy, fmt } from "@/components/find/parts";
import { BlogList } from "@/components/home/BlogList";
import { Showcase } from "@/components/home/Showcase";
import { useCorpusStats } from "@/components/site/kit";
import { PY_INSTALL, R_INSTALL } from "@/lib/install-snippets";
import { MCP_URL } from "@/lib/mcp-snippets";
import { CITATION } from "@/lib/site-facts";
import { millions } from "../../functions/_shared/home-totals";
import "@/styles/palette.css";
import "@/styles/finder.css";
import "@/styles/clearing-shared.css";
import "@/styles/clearing.css";
import "@/styles/home.css";

// The home page. The first screen holds the three ways in, in the order they matter: add singlet.bio to an AI assistant, describe
// cells in the search page's own field (src/components/find/Clearing.tsx, which changes nothing while you type and hands the
// description to /search on Return), or install the Python or R package. The next three screens each lead with one of the atlas's
// numbers: its cells over the wheel of cell types, its studies over the conditions that share them, its samples over the controls
// that narrow them. The last two are tools: what is chosen in them is handed to /search. Then the blog, who supported the work,
// the license and the citation.

const CellWheel = lazy(() => import("@/components/home/CellWheel"));
const ConditionNet = lazy(() => import("@/components/home/ConditionNet"));
const SampleFilter = lazy(() => import("@/components/home/SampleFilter"));

/** The assistants docs/mcp has steps for, each under the mark people know it by and linked to its own section there. */
export const ASSISTANTS: { mark: MarkName; name: string; anchor: string }[] = [
  { mark: "claude", name: "Claude", anchor: "claude" },
  { mark: "openai", name: "ChatGPT and Codex", anchor: "chatgpt-codex" },
  { mark: "cursor", name: "Cursor", anchor: "cursor" },
  { mark: "copilot", name: "Copilot in VS Code", anchor: "copilot" },
];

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

/** The two languages the package comes in, each under its own logo (public/logos), with the line that installs it. */
const LANGUAGES = [
  { name: "Python", logo: "/logos/python.png", line: PY_INSTALL },
  { name: "R", logo: "/logos/r.png", line: R_INSTALL },
];

const THANKS: { name: string; logo: ReactNode; href: string; text: ReactNode }[] = [
  {
    name: "Anthropic",
    href: "https://www.anthropic.com/news/ai-for-science-program",
    logo: <img src="/logos/support/anthropic.svg" alt="Anthropic" className="mono" />,
    text: "Anthropic's AI for Science program",
  },
  {
    name: "ACCESS",
    href: "https://access-ci.org/",
    logo: (
      <>
        <img src="/logos/support/access.svg" alt="ACCESS" className="day" />
        <img src="/logos/support/access-night.svg" alt="ACCESS" className="night" />
      </>
    ),
    text: "NSF ACCESS Allocation BIO260157, Purdue University Cluster",
  },
  {
    name: "Grand Valley State University",
    href: "https://www.gvsu.edu/",
    logo: (
      <>
        <img src="/logos/support/gvsu-blue.svg" alt="Grand Valley State University" className="day" />
        <img src="/logos/support/gvsu-white.svg" alt="Grand Valley State University" className="night" />
      </>
    ),
    text: "the IT Scientific Computing Team",
  },
  {
    name: "Chan Zuckerberg Initiative",
    href: "https://chanzuckerberg.com/",
    // the owner's file, with a lighter-lettered copy for dark mode: it stands taller than the others so its three lines read at their size
    logo: (
      <>
        <img src="/logos/support/czi.webp" alt="Chan Zuckerberg Initiative" width={2000} height={900} className="tall day" />
        <img src="/logos/support/czi-night.webp" alt="Chan Zuckerberg Initiative" width={2000} height={900} className="tall night" />
      </>
    ),
    text: "the Chan Zuckerberg Initiative Single-Cell Data Insights program, Cycle 3",
  },
];

const Home = () => {
  const nav = useNavigate();
  const stats = useCorpusStats();
  const [text, setText] = useState("");
  // what each figure's controls have narrowed its number to; null while everything is selected, when the atlas's own total shows
  const [studies, setStudies] = useState<number | null>(null);
  const [samples, setSamples] = useState<number | null>(null);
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
          <section id="get-started" className="hm-sec hm-hero" aria-label="Ways to use singlet.bio">
            <div className="frame hm-hero-in">
              <div className="hm-ai">
                <h1>Ask your AI assistant for cells.</h1>
                <p className="hm-lede">
                  singlet.bio is public human single-cell RNA-seq from GEO, reprocessed and labeled with one pipeline. Add it to your assistant to search the studies, compare groups, and load the cells.
                </p>
                <ul className="hm-apps" aria-label="Set it up in">
                  {ASSISTANTS.map((a) => (
                    <li key={a.name}>
                      <Link to={`/docs/mcp#${a.anchor}`}>
                        <Mark name={a.mark} size={22} aria-hidden="true" />
                        <span>{a.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="hm-addr">
                  <span>Connector address</span>
                  <code>{MCP_URL}</code>
                  <Copy text={MCP_URL} />
                </p>
              </div>

              <div className="hm-field" onFocus={loadVocab}>
                <Clearing value={text} asked="" onChange={setText} onSubmit={submit} vocab={touchOnly() ? NO_WORDS : vocab} />
                <div className="under">
                  <p className="hm-key">Press Return to search.</p>
                  <button type="button" className="hm-go lnk" onClick={submit} disabled={!text.trim()}>
                    Search
                  </button>
                </div>
              </div>

              <ul className="hm-code" aria-label="Install the package">
                {LANGUAGES.map((l) => (
                  <li key={l.name}>
                    <Link to="/docs#install">
                      <img src={l.logo} alt="" width={22} height={22} />
                      <span>{l.name}</span>
                    </Link>
                    <code>{l.line}</code>
                    <Copy text={l.line} />
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <Showcase
            id="cell-types"
            number={stats ? millions(stats.cells_in_files) : "–"}
            unit="cells"
            title="Every cell is labeled the same way, whatever study it came from."
            caption="Each arc is a cell type, as wide as the cells called as it. General types sit in the inner ring and specific ones outside them. Select an arc to search for those cells."
          >
            <CellWheel />
          </Showcase>

          <Showcase
            id="conditions"
            number={studies !== null ? fmt(studies) : stats ? fmt(stats.studies_with_files) : "–"}
            unit={studies !== null ? (studies === 1 ? "study in your selection" : "studies in your selection") : "studies"}
            title="Choose conditions that share studies, then search their cells."
            caption="Each circle is a disease or a kind of perturbation, sized by its cells, and a line joins two that appear in the same study. Select circles and narrow the lists: the count is the studies with a sample that fits all of it. Lines come from shared studies, not from curated case-control contrasts."
          >
            <ConditionNet onCount={setStudies} />
          </Showcase>

          <Showcase
            id="samples"
            number={samples !== null ? fmt(samples) : stats ? fmt(stats.samples_in_files) : "–"}
            unit={samples !== null ? (samples === 1 ? "sample in your selection" : "samples in your selection") : "samples"}
            title="Narrow the samples by age, sex, ancestry and source."
            caption="Everything starts selected. Leave a value out and every count updates to the samples that fit all the controls at once. A sample counts under the sex and ancestry called for most of its cells, and its age is the one the study stated."
          >
            <SampleFilter onCount={setSamples} />
          </Showcase>

          <BlogList />

          <section id="cite" className="hm-thanks" aria-labelledby="thanks-h">
            <div className="frame">
              <h2 id="thanks-h">Supported in part by</h2>
              <ul className="hm-orgs">
                {THANKS.map((t) => (
                  <li key={t.name}>
                    <a href={t.href} target="_blank" rel="noopener noreferrer" className="hm-logo" aria-label={t.name}>
                      {t.logo}
                    </a>
                    <p>{t.text}</p>
                  </li>
                ))}
              </ul>
              <div className="hm-terms">
                <div>
                  <h3>License</h3>
                  <p>
                    All data is released under{" "}
                    <Link to="/data-license" className="u">
                      CC0
                    </Link>
                    . The code is MIT.
                  </p>
                </div>
                <div>
                  <h3>How to cite</h3>
                  <p>{CITATION(2026)}</p>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
      <Footer />
    </div>
  );
};

export default Home;
