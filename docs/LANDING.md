# The home page and the search page: who arrives, what they want, what the pages do

singlet.bio is a conversation about cells: describe the cells you need, see that what came back is what you
asked for, set groups side by side, and take exactly those cells. The home page is the box to describe them in
and the reasons to trust it. The search page is the conversation. How the data is made lives on `/about`.

Direction set by the owner on 2026-12-02 and 2026-12-03. In their words: "the hero is dizzyingly busy", "all
content should point towards the value the user can get", "don't overwhelm the user with numbers", "avoid
over-styling"; then "think more about a chat search as opposed to a simple search", "the chat could encourage
longer descriptions", "add multiple searches into one download bundle", "assemble contrasts and name their
groups", "good contrasts should also exclude confounding sources of variation", "reassurance that the data we
retrieved was responsive to the user's query", "a big long list of studies does not appeal to me", "the hero
section should span the full viewer height", "not mention pricing for now", "you should not mention .s1
anywhere". How pages are scored against comparable sites is in `docs/DESIGN-LAB.md`.

**2026-12-11 (owner): connector first.** The hero is the promise in large type ("Every public single-cell study,
reprocessed one way and ready for your AI.") beside the logo's tile field, with one button down to `#connect`. The page then
runs: connect your AI (three steps: add the connector, sign in with Google or GitHub, ask; the first sign-in creates the free
account, so the no-account endpoint is not promoted), Python and R, search on the site (the box plus a real screenshot of
singlet.bio/search, `public/img/home/`), the ten checks, scope, a website citation (no paper or preprint) and the closing
call. "Developed by the DeBruine Lab at Grand Valley State University." The sections below describe the earlier search-first page.

## What a visitor wants

A subset of cells, now, to test an idea: a handful of the right cells, or both sides of a comparison that is
already labelled (healthy and diseased, treated and untreated), asked for in language instead of a portal. They
do not want to hear about file formats or pipelines. They care about speed, quality, scope, and getting the
cells into the tool they already use.

| Visitor | Their question | First action |
|---|---|---|
| Bench scientist | "Is there data on my cell type in my disease? Can I check my gene first?" | Describes the cells; reads the reply; compares a few genes without downloading |
| Computational biologist | "Can I get comparable cells for exactly these two cohorts?" | Names both groups; reads what else differs between them; copies the Python or R lines |
| Model builder | "Can I pull many labelled cells?" | Reads the timings; uses the packages |
| AI assistant or agent | "What is this, and how do I call it?" | Reads the HTML (the content is in it), `/llms.txt`, then the API or the connector |
| Lab lead, reviewer, funder | "Who runs it, how was it made, can we cite it?" | Opens About |

## The home page

**First screen.** It fills the window on a phone, a laptop and a large display (`100svh` less the bar). A
greeting as the headline, one sentence, and a box to write in, drawn like the box of an assistant: several lines
tall, no magnifying glass, a round send button, Enter to send. Its placeholder and the hint under it ask for a
description, not keywords. Under the box are three things to ask, each one click away. While the visitor types,
that line says what the atlas holds for the words so far, read with the built-in vocabulary so it costs
nothing; a sentence that names two kinds of donor is announced as a comparison. A line at the foot says the
site is in research preview and free to use.

**Greetings.** Fifty of them (`src/lib/greetings.ts`), each a question a researcher is already asking
themself. The page is built with the first, "What cells do you need?", which is also what a first-time
visitor and a crawler read. A returning visitor gets another, picked when the page opens, and a signed-in
visitor is greeted by first name. `public/route-guard.js` keeps the greeting out of sight for a returning
visitor until the app has picked it, so it is never seen changing.

**Below it**, each part a heading, a few sentences and at most one figure:

1. *Speed*: requests as they would be typed, each a link that runs it, with the time from pressing Enter to
   having what was asked for (`scripts/cells/retrieval-bench.mjs`; every row carries its date). A row is only
   written if the search reads every word of it.
2. *Quality*: the ten things true of every cell that can be found, as a checklist. Thresholds come from
   `/api/stats`; the wording follows `docs/QC.md`.
3. *Scope*: how many cells, what they are labelled with, and pairs that give both sides of a comparison.
4. *Connector*: "Install the singlet.bio connector in your AI workspace", with the steps for Claude, Claude
   Code, Cursor and ChatGPT, and two things to ask once it is connected. The steps are those of `/docs/mcp`.
5. *Python and R*: one example each, and the formats they lead to.
6. *Research preview*: free to use. Nothing about price, costs or allowances appears anywhere a visitor reads
   (`docs/BILLING.md` is internal).

## The search page (`/search`)

A conversation. What the visitor said is on the right, as a message they sent. The reply is plain text on the
left, composed from the search's own answer (`src/lib/reply.ts`), never generated:

- **What was read**, as a sentence ("I read that as human T cells from blood.") and as removable parts. Words
  the atlas does not record are named, not ignored.
- **The count**, with samples, studies and the time it took.
- **Whether that is what was asked for**: the more specific cell types a term brought with it, how the cells
  divide on what was not asked for, and how much of the atlas records each field that was filtered on, since a
  cell whose study did not say cannot match.
- **Narrow it down**: the fields on which this answer splits, each value with its share. One click narrows; or
  the visitor writes the next message ("only women", "over 60"). The box says what a message will do: narrow
  these cells, or ask for different ones.
- **Earlier turns** stay above, each a link back to its answer.
- **Where they come from** and **how far to trust the labels** are closed until asked for. There is no list of
  studies to scroll through; the study catalog is `/browse`.

### Groups and comparisons

A set of cells can be kept as a named group ("Keep as a group"). Groups are held in the browser
(`src/lib/groups.ts`), shown at the side, renamed in place, opened again to narrow, and removed. Two or more
are a comparison. Three ways to make one:

- Ask for one set, keep it, ask for another, keep it.
- Name both in one sentence. "T cells from the blood of healthy donors and of COVID-19 patients" matches
  nothing as one set, because no donor is both, so it is read as two groups (`exclusiveGroups` in
  `src/lib/contrast.ts`).
- "Compare as groups" on any narrowing row makes one group per value.

**The check.** A comparison is only as good as what its groups share. `checkGroups` reads each group's answer
and reports what differs besides the fields the groups are told apart by: whether any study has cells in
every group (if none, laboratory and comparison cannot be separated), and tissue, assay, sex, treatment, donor
status and sample kind where at least half of every group's cells record them. Where one value is well
represented in every group it offers to keep only that value in all of them; where some studies hold every
group it offers to keep only those. Cell type composition is left out: that is biology, not confounding.

**Taking them.** The same number of cells from each group, as one zip with a folder of standard matrix files
per group and a table of what each group is (packed in the browser, `src/lib/zip.ts`), as Python that returns
one AnnData with a group column, as R that returns one object per group, or as words to paste into an
assistant that has the connector (`src/lib/cell-code.ts`).

## The study catalog (`/browse`)

For finding a study, not cells: one box that searches studies, one "Narrow by" line whose fields open in
place, the count and view choices as words on one line, and studies as rows. See the comments in
`src/pages/Browse.tsx` and `src/components/browse/Narrow.tsx`.

## What the search reads

The reader is `functions/_shared/cells/nl.ts`: ontology labels and synonyms, sex, organism and sample
properties, negation, and since 2026-12-03 ages in words ("over the age of 70", "under 18", "aged 20 to 40",
read as recorded whole years), "PBMCs" as cells taken from blood, and a wanted number of cells ("20,000
macrophages", returned as `question.amount` and used as the amount to take).

## Rules

- **Simple.** Headings and sentences. No small capitals above headings, no numbered section markers, no box
  around something that does not need one: a section is set apart by its ground or a hairline. One bordered
  thing per page: the box the visitor writes in. One filled button per view.
- **Type** at the sizes comparable sites use: a 44 px headline, 30 px section headings, 16 to 18 px text.
- **Few numbers.** A number appears when it is the answer (the count, a time) and nowhere as decoration.
- **Value, not mechanism.** The storage format is never named: a visitor gets AnnData, SingleCellExperiment,
  Seurat or standard matrix files. Pipelines, layers and reference genomes belong on `/about` and `/docs`.
  `src/test/site-pages.test.tsx` holds the main pages to this, and to saying nothing about price.
- **Nothing invented.** Every number is live, or measured on the live site and dated. Replies are composed
  from the answer; an example is shown only if the search answers it on the day of the build
  (`scripts/landing-snapshot.mjs`).
- **Colour means something.** Amber is for a warning.
- The home page's content is in the HTML (`scripts/prerender.mjs`) and reads correctly with JavaScript off.
- axe-core WCAG 2 A/AA: no failures in light and dark, desktop and phone; every link and button at least 24 px
  (`scripts/design-lab/axe.mjs`; `LAB_STORAGE` seeds kept groups or a returning visitor).
