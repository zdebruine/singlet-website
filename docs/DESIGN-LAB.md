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
`serve-dist.mjs` serves `dist/` the way Cloudflare Pages does, for capturing a local build; timings from
localhost flatter the page, so score performance from a deployed preview. `axe.mjs` lists every failing element
and every tap target under 24 px; `shots.mjs` screenshots named sections.

## Rules of the lab

- Judges are fresh agents with no knowledge of which site commissioned the review. The brief is neutral, the
  site order differs per judge, and they judge only the captured evidence (no browsing, no reputation).
- The page earns its score. Nothing on the site addresses a reviewing agent, and nothing is shown to programs
  that is not shown to people: the prerendered HTML is the same page a browser draws.
- A change that raises a score by making a claim the data cannot back is reverted (`docs/LANDING.md`, Rules).
- Every round's captures, judgments and scoreboard stay in `design-lab-out/<run>/` (not committed).

## Results

| Run | What was scored | singlet.bio | Rank | Leader |
|---|---|---|---|---|
| `baseline` (2026-12-02) | The live site, 25 sites, 3 judges on overlapping sets | 5.81 | 17 of 25 | Supabase 8.51 |

Baseline, by measure (score, rank of 25): value proposition 8.0 (2), content 7.7 (4), agent affordances 7.3 (4),
trust 7.3 (13), first impression 6.3 (14), visual craft 6.3 (17), imagery 6.0 (15), action clarity 6.0 (10),
navigation 6.0 (17), mobile 6.0 (15), accessibility 5.7 (12), brand 5.0 (19), performance 2.7 (24),
machine-readable content 1.1 (24). The page was an empty shell without JavaScript, took 5.1 s to first paint
(one 1.4 MB script), had no visible `h1`, and put five buttons of equal weight in the first view.
