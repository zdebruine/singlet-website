# Design lab: scoring the site against its peers

The home page is developed against a discriminator: independent reviewing agents score singlet.bio and a panel of
comparable sites on the same captured evidence, with the same rubric, without being told which site the review is
for. The page is changed, captured again and re-scored until it leads. The scripts are in `scripts/design-lab/`.

Who the page is for and what each section must do is in `docs/LANDING.md`.

## The measures

Fourteen measures in four families, each scored 1 to 10 (`scripts/design-lab/RUBRIC.md` has the anchors):

| Family (weight) | Measures |
|---|---|
| Visual design (30%) | `first_impression`, `visual_craft`, `imagery`, `brand` |
| Customer clarity (30%) | `value_prop`, `action_clarity`, `trust`, `content` |
| Usability (20%) | `navigation`, `mobile`, `accessibility`, `performance` |
| Agent readiness (20%) | `machine_readable_content`, `agent_affordances` |

The visual and clarity measures are judged from screenshots. Accessibility, performance and the two agent
measures are judged from measured facts: axe-core (WCAG 2 A/AA), paint timings and bytes, and what one HTTP GET
without JavaScript returns (words, headings, links, structured data, `robots.txt`, `sitemap.xml`, `llms.txt`).

## The panel

Twenty-five sites were captured and screened (`scripts/design-lab/sites.json`). The standing panel is the
strongest of the similar products plus three sites widely held up as the standard for product pages that sell a
data or developer tool:

| Site | Why it is on the panel |
|---|---|
| CZ CELLxGENE Discover (cellxgene.cziscience.com) | The best-known curated single-cell portal |
| DISCO (immunesinglecell.org) | Single-cell atlas; the strongest usability of the atlases screened |
| Human Cell Atlas Data Portal (data.humancellatlas.org) | The reference consortium portal |
| Arc Virtual Cell Atlas (arcinstitute.org/tools/virtualcellatlas) | Closest in concept: public data reprocessed from SRA at scale |
| Lamin (lamin.ai) | Data platform for biology, built for code and agents |
| Pluto Bio (pluto.bio) | Commercial analysis platform; the strongest clarity of the bio products screened |
| Supabase (supabase.com) | Exemplar: highest overall in screening |
| DuckDB (duckdb.org) | Exemplar: a data tool with one clear action and the best agent readiness |
| Linear (linear.app) | Exemplar: highest visual design in screening |

Screened and left off: Broad Single Cell Portal, UCSC Cell Browser, Tabula Sapiens, CZI Virtual Cells Platform,
Allen Brain Cell Atlas, 10x Genomics, Parse Biosciences, BioTuring, LatchBio, Tahoe, Elucidata, Benchling,
Hugging Face Datasets, EvolutionaryScale, scverse (each scored below the panel member of its kind), and the
EMBL-EBI Single Cell Expression Atlas (its home page answered HTTP 500 at capture time).

## The search-first reference set

When the home page became a search box (2026-12-02), a second set was captured for layout and type, not for
scoring (`scripts/design-lab/sites.search.json`, run `search`): Google, Perplexity, Consensus, Exa, Semantic
Scholar, Google Dataset Search, Kaggle Datasets, Elicit, Undermind, FutureHouse and Synthesize Bio. (OpenEvidence,
Phind and scite refused the capture.) What they have in common, and what the home page takes from them:

- The box is the hero: 600 to 1,000 px wide, 50 to 60 px tall, 16 px text, a third of the way down the first view.
- The headline over it is a question or a plain label, often small (24 to 28 px on Perplexity, Consensus and
  Semantic Scholar); sites that explain themselves first use 44 to 64 px.
- Under the box: a few things to try, as plain links. Nothing else competes in the first view.

Type sizes measured on the panel and the reference set (the capture records every heading's size):

| | Headline | Section headings | Text |
|---|---:|---:|---:|
| Search-first products | 24 to 28 px | 15 to 22 px | 14 to 16 px |
| Data and developer products (Supabase, DuckDB, CELLxGENE, HCA, Arc) | 36 to 48 px | 28 to 36 px | 14 to 16 px |
| Marketing-led (Linear, Lamin, Pluto) | 60 to 74 px | 30 to 48 px | 13 to 16 px |
| singlet.bio, first redesign | 62 px | 46 px | 15 px |
| singlet.bio now | 46 px | 32 px | 16 to 18 px |

## Running a round

```bash
# 1. Capture: one GET without JavaScript, a desktop pass and a phone pass per site
node scripts/design-lab/capture.mjs --run r5 --only cellxgene,disco,hca,arc-vca,lamin,pluto,supabase,duckdb,linear
node scripts/design-lab/capture.mjs --run r5 --sites scripts/design-lab/sites.local.json   # the page under test

# 2. Evidence sheets (facts + three images per site)
node scripts/design-lab/bundle.mjs --run r5

# 3. Judges: three or more fresh agents, each given scripts/design-lab/JUDGE.md with the run name and its own
#    site order; each writes design-lab-out/r5/judgments/<name>.json

# 4. Scoreboard
node scripts/design-lab/score.mjs --run r5
```

`capture.mjs` uses the Chromium that Playwright installs (`LAB_CHROMIUM=<path>` points it at another build).
Before the timed load it opens `/robots.txt` on the same origin and turns the HTTP cache off, for every site:
the timings then describe a load over an open connection in a running browser. Without that, a headless browser
adds up to a second of process start-up on hosts that send a `Cross-Origin-Opener-Policy` header (singlet.bio
does), which is not something a visitor waits for.

Other tools: `serve-dist.mjs` serves `dist/` the way Cloudflare Pages does, for capturing a local build
(timings from localhost flatter the page, so score performance from a deployed preview). `routes.mjs` opens
each kind of route in a browser and fails if the wrong page is ever on screen or the console reports an error;
run it against a preview before merging, since it is the check that catches a bad `_redirects` rule. `axe.mjs`
lists every failing element and every tap target under 24 px. `paint.mjs` shows what delays the first paint.
`shots.mjs` screenshots named sections. A preview deployment is captured with `sites.preview.json`, whose
`shownAs` puts the page's intended address on the evidence sheet so the preview host does not single it out.

## Rules of the lab

- Judges are fresh agents with no knowledge of which site commissioned the review. The brief is neutral, the
  site order differs per judge, and they judge only the captured evidence (no browsing, no reputation).
- The page earns its score. Nothing on the site addresses a reviewing agent, and nothing is shown to programs
  that is not shown to people: the prerendered HTML is the same page a browser draws.
- A change that raises a score by making a claim the data cannot back is reverted (`docs/LANDING.md`, Rules).
- Every round's captures, judgments and scoreboard stay in `design-lab-out/<run>/` (not committed).

## Results

| Run | What was scored | Judges | singlet.bio | Rank | Next best |
|---|---|---|---|---|---|
| `baseline` (2026-12-02) | The live site, in a screening of 25 sites | 3, on overlapping sets | 5.81 | 17 of 25 | Supabase 8.51 (first) |
| `r4` (2026-12-02) | Redesign, first pass, on the branch preview | 3 | 8.53 | 1 of 10 | Supabase 8.10 |
| `r5` (2026-12-02) | Redesign, second pass, on the branch preview | 4 | 8.67 | 1 of 10 | Supabase 8.11 |
| `r6` (2026-12-02) | Search-first page, first pass | 3 | 7.81 | 2 of 10 | Supabase 8.15 (first) |
| `r7` (2026-12-02) | Search-first page, with the answer shown at rest and one data figure | 3 | 8.14 | 2 of 10 | Supabase 8.18 (first) |

All seven judges of `r4` and `r5` put singlet.bio first (in `r5`: 8.45 to 8.82, against 7.90 to 8.28 for the
second site). The baseline came from a wider screening with other judges, so its overall score is on a
slightly different scale; the measures below show the change.

By measure, score and rank (baseline rank is of 25, `r5` of 10):

| Measure | Baseline | `r5` | Leader in `r5` |
|---|---|---|---|
| first impression | 6.3 (14) | 9.0 (1) | singlet.bio |
| visual craft | 6.3 (17) | 8.0 (2) | Linear 9.8 |
| imagery | 6.0 (15) | 8.0 (3) | Linear 9.0, CELLxGENE 8.5 |
| brand | 5.0 (19) | 6.8 (7) | Linear 9.0 |
| value proposition | 8.0 (2) | 9.0 (1) | singlet.bio |
| action clarity | 6.0 (10) | 8.5 (2) | Supabase 8.8 |
| trust | 7.3 (13) | 9.0 (1) | singlet.bio |
| content | 7.7 (4) | 7.5 (1) | singlet.bio, Supabase |
| navigation | 6.0 (17) | 8.0 (3) | Supabase 8.8, DuckDB 8.3 |
| mobile | 6.0 (15) | 8.3 (1) | singlet.bio |
| accessibility | 5.7 (12) | 9.5 (1) | singlet.bio |
| performance | 2.7 (24) | 10.0 (1) | singlet.bio |
| machine-readable content | 1.1 (24) | 9.5 (1) | singlet.bio |
| agent affordances | 7.3 (4) | 10.0 (1) | singlet.bio, Supabase |

What changed between the baseline and `r5`, in measured facts: words of content in the HTML without JavaScript
0 to 1,683; page weight 1,588 KB to 345 KB; axe-core failures 16 to 0; tap targets under 24 px on a phone 32 to
0; a visible `h1`; structured data.

**The baseline's performance score is too low.** It was taken before the warm-up was added to the harness and
recorded a first paint of 5.1 s for the live site, which included about a second of browser start-up and a slow
moment on the network. Measured the same way as `r4` and `r5` (`WARM=1 node scripts/design-lab/paint.mjs`, three
runs each, 2026-12-02), the live site painted first at 0.44 to 0.66 s and the redesign at 0.37 to 0.69 s on a
fast connection: a small gain, not a tenfold one. With a fair performance score the baseline overall would be
about 0.2 higher. The difference that does not depend on the connection is what the first paint waits for: the
old page for 1.4 MB of script, the new one for its HTML and stylesheet.

After `r5` three notes from its judges were applied and checked with `routes.mjs` and `axe.mjs`, but not judged
again: the institution named in the first view, the header's Get started as a link, and the phone section bar
(it kept a stale highlight at the top of the page, and looked cut off at its right edge).

### The search-first page (`r6`, `r7`)

After `r5` the owner set a different direction (`docs/LANDING.md`): the home page is a search box and little
else, with no product picture in the hero, no section markers and almost no boxes. That page was scored against
the same panel. In `r7` it is level with the leader (8.14 against 8.18, inside the spread between judges, who
placed it first, second and third) and it reads very differently by family:

| Family | `r5`, the illustrated page | `r7`, the search-first page | Leader in `r7` |
|---|---:|---:|---|
| Visual design | 7.9 | 6.5 | Linear 9.1 |
| Customer clarity | 8.5 | 8.4 | singlet.bio |
| Usability | 8.9 | 8.8 | singlet.bio |
| Agent readiness | 9.8 | 9.5 | singlet.bio, Supabase |

It leads seven measures (value proposition 9.0, trust, content, mobile, accessibility 10, performance 10,
machine-readable content). What it gave up is imagery (5.0, ninth), brand (6.0, ninth) and visual craft (7.0,
seventh): every judge asked for a real screenshot of a result under the search box, which is what the owner
moved out of the first view. Between `r6` and `r7`, showing the example's answer at rest and adding one figure
drawn from a real answer raised imagery from 3.7 to 5.0 and the overall score from 7.81 to 8.14.

The panel is a check, not the goal. Where the owner's direction and the judges disagree (a plain first view
against an illustrated one), the page follows the owner.

### The conversation (2026-12-03)

The owner then asked for the search to become a conversation, for groups and comparisons, a first screen that
fills the window, and no pricing (`docs/LANDING.md`). That round was not scored against the panel. It was
checked by two independent reviewers given the code or the deployed pages and the owner's own words, and not
told what had been decided:

- A code review of the round found thirteen problems, eight of them in the new reading of ages and amounts
  (an ontology id taken for a number of cells, "Ki-67+" taken for an age, "under 30 or over 50" read as its
  opposite). All are fixed and each has a test in `src/test/cell-search.test.ts` or
  `src/test/search-chat.test.ts`.
- A design review of the deployed preview at three sizes and both schemes found fifteen; the ones acted on were
  the comparison panel hiding its download, group names that did not look editable, a two-group answer whose
  parts contradicted it, an empty slab under the download card, a date shown a day ahead, and wrapping on a
  phone.

The Python the search page prints was run as printed against the live API with scanpy, for one set, for two
named groups, and across several files. A judge round against the panel can be run on the new pages the same
way as before (`scripts/design-lab`); none has been.

### What still trails

- **Brand (6.8, seventh).** Every judge in both rounds said the same thing: teal with IBM Plex reads as a tidy
  system, not a memorable identity. The page now uses the logo's lit cell as punctuation and as a section
  marker, which moved the score from 6.3 to 6.8. More than that is an identity decision (a signature colour
  beside teal, a display typeface, a redrawn mark), and the brand page's rules forbid recolouring the lit cell.
- **Visual craft and imagery (8.0 each).** Linear leads both with real product screens in every section. The
  nearest equivalent here would be live screenshots of Browse and a study page.
- **Length.** Twelve desktop screens. Judges suggested merging Method with Format, or Get started with the demo.
