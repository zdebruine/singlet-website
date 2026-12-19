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

**2026-12-19 (owner), round 7: more names in the flow, and the fourth screen is an experiment to set up.** The owner asked for "more labels without grouping them all into other" in the flow: a column now names up to 16 values, down to 0.6% of its studies, and only the tail past that is drawn together. For the fourth screen the owner asked for "assembling your own natural contrast groups": "select some baseline and then assemble a contrast by modifying one variable from that baseline", see "the sample size associated with that modification", and "know what we are holding constant, and what we are varying". `DesignBuilder.tsx` is that: a sheet with a row for each variable (organ, origin, disease, called sex, called ancestry, treatment, cells or nuclei, assay), a column for the baseline and one for each arm, the changed value marked and the held ones repeated quietly, and under them each group's samples, cells and studies, with a note when an arm is small, comes from one study or shares no study with the baseline. The list beside the sheet is where values are chosen, each with the samples it would have while the rest is held: for the baseline (select its cell), or as the alternatives of a variable ("vary"). It opens on an example (healthy lung tissue against idiopathic pulmonary fibrosis); "Start your own" clears it to a prompt and each variable's most common values. "Search these groups" opens `/search` with the baseline as the filters of every group and each arm as a comparison (`c1.a.<field>=…`, B the baseline), two arms at most, the search page's limit for a visitor who is not signed in. Counts come from a table of the atlas's samples (`src/generated/home-design.json`, made by `src/lib/home-design-make.ts` from the search page's cube, counted by `src/lib/home-design.ts`); tests check baselines and arms against the cube through the address. The comparison bars of round 6 (`ContrastPairs.tsx`) are gone. Age is left out (one sample in six states it).

**2026-12-19 (owner), round 6: the flow keeps what is selected, several bands at a time, and the samples section became the comparisons.** The owner liked the flow and asked for four things, all in `StudyFlow.tsx`. A band whose name is cut short or left out for lack of room says its name and its studies in a small label under it while the pointer or a finger is on it. Several bands of one column can be selected, and the next column is then of all their studies together, counted as the search page counts that field with several values. What is selected is kept: pointing elsewhere only looks past the last column kept, and only selecting a kept band again, a name in the line above or "Start over" changes it. A band of the last column opens `/search` with everything kept and that band. To count any selection the figure now reads a table of the atlas (`src/generated/home-flow.json`, one row for each study and each combination of origin, organ, called sex, called ancestry and disease its cells have) and counts its columns from it as the visitor selects (`flowView` in `src/lib/home-snapshot.ts`); tests check selections against the search page's cube. The owner disliked the samples treemap and suggested "natural contrasts between studies, or perturbations". The fourth screen is now the curated comparisons (`ContrastPairs.tsx`): each row is one comparison of a condition with its control that two or more studies make, the condition's cells left of the middle and the control's right, the studies between, the ones made by the most studies first. A row opens `/search?contrast=…&hold=organism`, the address `/contrasts` uses, and the headline is the atlas's curated contrasts. The rows come from `/api/cells/contrast?recurring=1` (`src/generated/home-contrasts.json`). Both generated files are committed and the build uses them as they are; `npm run snapshot:home` refreshes them by hand, because a build machine can be served an atlas that differs from the browser's under one version. `SampleMap.tsx` and its data are gone.

**2026-12-18 (owner), round 5: the studies are a flow that is split a step at a time.** The owner disliked the dot field and asked for "an alluvial flow diagram that iteratively decomposes the composition of studies with a combination of ancestry, sex, origin, disease, etc. so when you mouseover one layer another appears ... or if you click on it then when you get to a leaf it shows all cells with that". `StudyFlow.tsx` replaces `StudyField.tsx`: all studies flow into a column of origins (sample source), and pointing at a band draws its split as the next column, by organ, then called sex, called ancestry, and disease. Selecting a band keeps it; the line over the figure names the path, each name leads back to that step, and "Search these cells" opens `/search` with every filter on the path. A band that splits no further is that search. At rest the largest origin shows its organs, so the figure reads as a flow before anything is touched. Band widths are studies as a search counts them (a study with samples of two kinds is in both bands). Values under 2.5% of a column are drawn together as "other", asked for as `not.<field>=` their named neighbors; "not stated" is gray and last; a band of fewer than five studies is a leaf. On a narrow screen the flow runs down the page, and a finger splits on the first tap and keeps on the second. The tree (about 1,400 bands) is counted at build by `src/lib/home-snapshot.ts`; `home-studies.json` is gone. The fine print under each section's title was also removed this round, at the owner's request.

**2026-12-18 (owner), round 4: the study and sample sections are figures to look at, with no controls.** The owner's brief: "be flexible, be generalizable, be simple, be intuitive, promote above all a beautiful UI/UX and good lead-in to the search page. The cell type plot is very effective. It doesn't need to be all-encompassing." Both sections now follow the wheel's model: one figure, pointing at a mark lights it and reads it out in a fixed line, and selecting it opens `/search` with that mark's filter (`f=1` and the field's own names, so the search page counts exactly what the figure said). The condition network, the age histogram and their checkbox lists are gone, with `ConditionNet.tsx`, `SampleFilter.tsx` and `table.tsx`. Studies (`StudyField.tsx`, section `#studies`): every study is one dot, as wide as its cells, gathered with the organ most of its cells came from and colored by sample source; a study that states no organ gathers with its lab-grown source, and the rest form one group. Pointing at a group lights every study with a sample of that organ, wherever its dot sits, and the dot under the pointer names its study (titles are a separate file, `home-studies.json`, fetched on the first pointer move). The color key is a search by sample source. On a narrow screen the figure turns on its side. Samples (`SampleMap.tsx`): a treemap whose areas are samples, a block for each ancestry called from the reads, shaded by called sex, split by stated organ; a tile asks for all three, a block's name for the ancestry, the key for a sex. A sample is drawn once, under the labels most of its cells carry and its first organ; the cells read out are the ones a search finds. Layout and counts are made at build by `src/lib/home-snapshot.ts` (`npm run snapshot:home`); `src/test/home-figures.test.ts` reads every mark's address back through the search page's own code and cube. Left out on purpose: disease and perturbation (stated for too few studies to carry a section), age, cells or nuclei, and any multi-select; the search page's rail has all of them.

**2026-12-18 (owner), round 3: no labels beside the rows, a number per section, and two figures that are tools.** Everything is centered in the frame and each section has its own faint ground. The first screen keeps the ways in (assistants, the search field, then Python and R under their logos); the atlas's three numbers moved out of it, one to each of the next sections as its headline. Cells: the wheel. Studies: the conditions that share studies (`ConditionNet.tsx`), now a way to choose cells. Its layout is fixed at build; selecting circles builds a selection, lists narrow it by called sex, called ancestry and sample source, the headline counts the studies with a sample that fits all of it, and "Search these cells" hands it to `/search`. Samples: `SampleFilter.tsx`, an age histogram linked to lists for sex, ancestry, sample source and cells or nuclei, everything selected at first; the headline and every count are of samples that fit all the controls. Both count from one per-sample table in `src/generated/home-snapshot.json` (`src/components/home/table.tsx` reads it), so every number is a true joint count; a sample's sex and ancestry are the ones called for most of its cells. Then the blog row (the newest published posts from `/api/blog/latest`, each under its share image) and the supporters. Explore left the navbar; `/explore` still works and the study page links to it.

**2026-12-18 (owner): the home page is four screens in the search page's design ("the clearing").** Each screen is one browser height. The first holds the ways in, in the order they matter: add singlet.bio to an AI assistant (the assistants `/docs/mcp#setup` has steps for, under their marks, and the connector address to copy), describe cells in the search page's own field (`src/components/find/Clearing.tsx`; Return hands the description to `/search`), then the Python and R install lines, and the atlas's three live numbers. The next three screens are figures drawn from the atlas's own counts, each mounted when the visitor reaches it (`src/components/home/Showcase.tsx`): the wheel of cell types (`CellWheel.tsx`, from the atlas snapshot), the diseases and kinds of perturbation joined where they share a study (`ConditionNet.tsx`), and the donors' ages by called sex (`LifePyramid.tsx`). The last two read `src/generated/home-snapshot.json`, which `npm run snapshot:home` counts and lays out at build from `/api/cells/atlas` (`src/lib/home-snapshot.ts`). The network uses study co-occurrence because the curated contrasts are not yet reviewed or served publicly; its caption says so. Every arc, circle and bar is a link to `/search`. Under the figures: acknowledgements (Anthropic's AI for Science program, ACCESS for Purdue Anvil in ACCESS's own wording, GVSU's Clipper), the license and the citation. The navbar and footer take the search page's wider frame on `/` and `/search`. Page: `src/pages/Home.tsx`; styles: `src/styles/home.css`; tests: `src/test/home-page.test.tsx`.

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
- **The studies** the cells come from are the body of the page (below). **How far to trust the labels** is closed
  until asked for.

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

**Taking them.** The same number of cells from each group, as one zip with one matrix for every group (below),
as Python that returns one AnnData with a group and a study column, as R that returns one SingleCellExperiment
with the same columns, or as words to paste into an assistant that has the connector (`src/lib/cell-code.ts`).

## One search for cells and studies (2026-12-11)

The owner: "The 'Search' page should really replace the 'Studies' page and you can also search for studies. The
search page in fact returns studies and if there are things more specific within a study then we show a colored
tag for how many cells inside of that study met search criteria or what group of the criteria they aligned with."
`/browse` now redirects to `/search` with the same query string (its `q`, or `raw`, becomes `q`;
`browseToSearch` in `src/lib/search-routing.ts`), and "Studies" leaves the navigation.

**The page.** What was read and the count stay at the top: they are the reassurance that the search answered the
question. Narrowing is one line, "Narrow by" and a pill per field; a field opens its values in place. The body is
the list of studies (`src/components/search/StudyList.tsx`, `src/lib/study-list.ts`), ranked by how many of their
cells match. A row is the study's title and accession (both link to `/study/GSE…`), its organism, tissue, disease,
assay and year in one line, and what matched inside it as tags. Twenty rows at a time. Under the list, "Save as a cohort"
keeps every listed study as a named, private cohort (`/c/<id>`) with the question and filter that found them, as
`/browse`'s selection bar did; the connector's `get_cohort` reads it.

**Finding a study.** The same words go to the catalog's study search (`/api/search`, the same code `/browse` used).
A study whose title holds every word of the question, or whose accession is in it, is put first and marked "Title
match" or "Accession match", whether or not cells were asked for: "IPF cell atlas" gives the IPF Cell Atlas first,
then the studies with IPF cells. An accession in the question is also read as a filter on that study's cells
(`study` field), so "GSE136831" shows the study first with all its cells, and "T cells GSE136831" only its T
cells. Words that describe no cells but match studies (an author's term, a project name) list those studies.

**Tags.** One set of cells: one tag per study, "N cells match", with its samples beside it. With kept groups, one
tag per group present in the study, in the group's color, with its name and cell count; a legend above the list
maps colors to names. Colors are the plot palette's validated order without amber, which the site keeps for
warnings (`--g1` to `--g6` in `src/styles/landing.css`, a light and a dark value each). Every tag also carries the
group's name, so color is never the only signal.

### Grouping

**What a group is.** A named filter, held in the browser (`src/lib/groups.ts`), with a color from its place in the
list. At most `MAX_GROUPS` (6): beyond that the colors stop being told apart and a comparison stops being one
question. At the limit the buttons that add groups are disabled and the panel says to remove one first. Groups are
renamed in place (the name field in the panel), opened again to narrow ("Open", then "Update … to these cells"),
and removed one by one or all at once ("Start over").

**Natural contrasts.** The comparisons people come for are already labelled: healthy and diseased donors, untreated
and treated samples. When an answer splits on them, one button makes both groups (`naturalContrasts` in
`src/lib/contrast.ts`), with everything else the question asked for kept in both:

- a question about one disease: "Compare healthy vs idiopathic pulmonary fibrosis" (healthy donors, the same cell
  type and tissue). The healthy side is counted first and the button is not offered when it has no cells.
- an answer that holds both healthy and diseased donors: healthy against its largest disease.
- an answer that holds untreated and treated samples: "Compare untreated vs treated".

The reference side comes first, so it takes the first color. Two dots in the button preview the colors the groups
will get. Once both sides are kept, the button goes away.

**Several criteria as groups.** Three more ways, all kept from before: keep one answer, ask another and keep it
too; name two groups in one sentence ("from healthy donors and from COVID-19 patients" matches nothing as one set
and is offered as two groups); or name several values of one field ("lung or liver") and "Compare lung with liver
as groups". Any "Narrow by" field also has "Compare as groups", one group per value (up to four).

**Which studies the list shows.** With groups kept, the list is theirs: every study any group has cells in, one tag
per group. When the visitor has asked something else since, a switch above the list says "This answer" or "Your
groups"; keeping a comparison shows the groups.

**Per-study composition.** A study holding every group is the most valuable kind of comparison: its groups were
collected, processed and sequenced by the same laboratory. Such a row has a teal rule at its left and says "Both
groups in one study" (or "Every group in one study"). A study with only some groups says which are missing ("No
Healthy cells"). Above the list one sentence counts them ("3 of 9 studies hold every group") and offers to keep only
those studies in every group; when none does, it says that laboratory and group cannot be told apart. The list sorts
by "Most cells" or "Every group first" (the default with two or more groups), and "Only studies with every group"
hides the rest.

**Confounders.** The comparison panel keeps its check (`checkGroups`): what else differs between the groups besides
what they are compared on (tissue, assay, sex, treatment, donor status, sample kind), with one click to even it out
where a value is well represented in every group, and whether any study holds every group.

### The download for groups

One zip, `singlet-groups.zip`, holding one folder, `singlet_groups/`:

- `matrix.mtx.gz`, `features.tsv.gz`, `barcodes.tsv.gz`: every group in one matrix (10x layout), so
  `scanpy.read_10x_mtx` and `Seurat::Read10X` open it once.
- `obs.tsv.gz`: one row per cell, with `group` and `study` after the cell id, then sample, cell type, sex, ancestry
  and the sample facts. A cell that matches two groups is listed once and its group names both ("A; B").
- `groups.tsv`: each group's cells in the file, its matching cells, samples and studies, and its filter (JSON).
- `studies.tsv`: the cells of each group in each study.
- `README.txt`: each group's definition (its filter), counts and studies, the studies that hold every group, how to
  read the files, and the citation: "DeBruine Lab, Grand Valley State University. singlet.bio: public single-cell
  RNA-seq studies, reprocessed from raw reads. https://singlet.bio", with the date.
- `manifest.json`: the source samples and which cells belong to which group.

The server makes the matrix: `/api/cells/export` takes `groups` (a JSON list of `{name, where}`, up to 8), samples
each group's cells across its own studies (`functions/_shared/cells/spread.ts`, the rule in `docs/CELL-SEARCH.md` → Export) and sends every cell to the data Worker as one export (`planGroupExport` in
`functions/_shared/cells/export.ts`). The file's 10,000 cells are shared between the groups (`perGroupCells`), and
the panel says so. `manifest.json`'s `provenance.groups` lists each group's cells; the browser adds the two columns
and the README from it (`src/lib/group-bundle.ts`) without touching the matrix. No D1 writes. The Python and R tabs
fetch the same filters and return one object with a `group` column (Python reads the files up to 10,000 cells per group and streams through
the singlet package past that; R uses `singlet_cells_slice` and `singlet_gather`).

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
