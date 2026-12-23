import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Mark, type MarkName } from "@/components/Marks";
import { fmt } from "@/components/find/parts";
import { roundMillions } from "../../../functions/_shared/home-totals";
import "@/styles/home-hero.css";

// The home page's first screen: what the atlas is and the ways in on the left, the atlas itself on the right as the wheel of cell
// types. The ways in, in the order they matter: add singlet.bio to an AI assistant, search in the browser, load in Python or R.
// Each assistant's mark goes to its own setup steps (/docs/mcp#…), each language's logo to its own install steps (/docs#install-…).

const CellWheel = lazy(() => import("@/components/home/CellWheel"));

/** The name beside each assistant's mark: short, so the four fit on one line. The full name is the link's label. */
const SHORT: Record<string, string> = { claude: "Claude", "chatgpt-codex": "ChatGPT", cursor: "Cursor", copilot: "Copilot" };

/** The two languages the package comes in, each under its own logo (public/logos) and linked to its install steps. */
export const LANGUAGES = [
  { name: "Python", logo: "/logos/python.png", to: "/docs#install-python" },
  { name: "R", logo: "/logos/r.png", to: "/docs#install-r" },
];

const ANTHROPIC = "https://www.anthropic.com/news/ai-for-science-program";

export function Hero({ assistants, cells, studies }: { assistants: { mark: MarkName; name: string; anchor: string }[]; /** in the atlas now; undefined until the count arrives */ cells?: number; studies?: number }) {
  // the wheel is drawn in the browser only, so the prerendered page and its first render agree
  const [drawn, setDrawn] = useState(false);
  useEffect(() => setDrawn(true), []);
  const wait = <div className="hm-wait" aria-hidden="true" />;
  return (
    <section id="get-started" className="hm-sec hh" aria-label="Ways to use singlet.bio">
      <div className="frame hh-in">
        <div className="hh-say">
          <h1>Ask your AI assistant for cells.</h1>
          <p className="hh-lede">
            singlet.bio is an open atlas of {cells ? roundMillions(cells) : "–"} human cells from {studies ? fmt(studies) : "–"} public studies, reprocessed from raw reads with one pipeline. Every cell is labeled the same way.
          </p>
          <div className="hh-go">
            <Link to="/docs/mcp" className="hh-btn">
              Add singlet.bio to your assistant
            </Link>
            <Link to="/search" className="hh-btn teal">
              Search cells in your browser
            </Link>
          </div>
          <div className="hh-row hh-apps">
            <span>Set up in</span>
            <ul aria-label="Set it up in">
              {assistants.map((a) => (
                <li key={a.anchor}>
                  <Link to={`/docs/mcp#${a.anchor}`} aria-label={a.name} title={a.name}>
                    <Mark name={a.mark} size={20} aria-hidden="true" />
                    <b>{SHORT[a.anchor] ?? a.name}</b>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="hh-row hh-code">
            <span>Load in</span>
            <ul aria-label="Load in">
              {LANGUAGES.map((l) => (
                <li key={l.name}>
                  <Link to={l.to}>
                    <img src={l.logo} alt="" width={20} height={20} />
                    <b>{l.name}</b>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <p className="hh-proof">
            <span>Open data, CC0</span>
            <span>
              Selected for{" "}
              <a href={ANTHROPIC} target="_blank" rel="noopener noreferrer" className="u">
                Anthropic's AI for Science program
              </a>
            </span>
          </p>
        </div>
        <div id="cell-types" className="hh-wheel">
          {drawn ? <Suspense fallback={wait}>{<CellWheel />}</Suspense> : wait}
        </div>
      </div>
    </section>
  );
}
