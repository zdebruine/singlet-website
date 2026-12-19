import { lazy, type ReactNode } from "react";
import { Link } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import type { MarkName } from "@/components/Marks";
import { fmt } from "@/components/find/parts";
import { BlogList } from "@/components/home/BlogList";
import { Hero } from "@/components/home/Hero";
import { Showcase } from "@/components/home/Showcase";
import { useCorpusStats } from "@/components/site/kit";
import { CITATION } from "@/lib/site-facts";
import "@/styles/palette.css";
import "@/styles/finder.css";
import "@/styles/clearing-shared.css";
import "@/styles/clearing.css";
import "@/styles/home.css";

// The home page. The first screen (src/components/home/Hero.tsx) says what the atlas is and holds the ways in, in the order they
// matter: add singlet.bio to an AI assistant, search in the browser, load in Python or R. Beside them is the atlas itself, as the
// wheel of cell types. The next two screens each lead with one of the atlas's numbers: its studies as a flow split a step at a time,
// and its samples as a case-control experiment to set up, a baseline and the arms that change one variable of it. Every mark in
// them is a way to /search. Then the blog, who supported the work, the license and the citation.

const StudyFlow = lazy(() => import("@/components/home/StudyFlow"));
const DesignBuilder = lazy(() => import("@/components/home/DesignBuilder"));

/** The assistants docs/mcp has steps for, each under the mark people know it by and linked to its own section there. */
export const ASSISTANTS: { mark: MarkName; name: string; anchor: string }[] = [
  { mark: "claude", name: "Claude", anchor: "claude" },
  { mark: "openai", name: "ChatGPT and Codex", anchor: "chatgpt-codex" },
  { mark: "cursor", name: "Cursor", anchor: "cursor" },
  { mark: "copilot", name: "Copilot in VS Code", anchor: "copilot" },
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
  const stats = useCorpusStats();
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <div className="fx cl hm flex-1">
        <main>
          <Hero assistants={ASSISTANTS} cells={stats?.cells_in_files} studies={stats?.studies_with_files} />

          <Showcase
            id="studies"
            number={stats ? fmt(stats.studies_with_files) : "–"}
            unit="studies"
            title="Every study can be narrowed by origin, organ, sex, ancestry and disease."
          >
            <StudyFlow />
          </Showcase>

          <Showcase
            id="design"
            number={stats ? fmt(stats.samples_in_files) : "–"}
            unit="samples"
            title="Set a baseline, change one variable, and see the sample sizes of the experiment before you search."
          >
            <DesignBuilder />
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
