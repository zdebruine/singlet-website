import { lazy, useState, type ReactNode } from "react";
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
// wheel of cell types. The next two screens each lead with one of the atlas's numbers: its studies over the conditions that share
// them, its samples over the controls that narrow them. Both are tools: what is chosen in them is handed to /search. Then the
// blog, who supported the work, the license and the citation.

const ConditionNet = lazy(() => import("@/components/home/ConditionNet"));
const SampleFilter = lazy(() => import("@/components/home/SampleFilter"));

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
  // what each figure's controls have narrowed its number to; null while everything is selected, when the atlas's own total shows
  const [studies, setStudies] = useState<number | null>(null);
  const [samples, setSamples] = useState<number | null>(null);
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <div className="fx cl hm flex-1">
        <main>
          <Hero assistants={ASSISTANTS} cells={stats?.cells_in_files} studies={stats?.studies_with_files} />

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
