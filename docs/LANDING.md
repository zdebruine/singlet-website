# The home page and the search page: who arrives, what they want, what the pages do

singlet.bio is a search: describe the cells you need, get exactly those cells. The home page is that search box
and four reasons to trust it. The search page is where the question is answered, narrowed and turned into a
download. How the data is made lives on `/about`, not on either of these.

Direction set by the owner on 2026-12-02, after a first redesign that was judged well and read badly: "the hero
is dizzyingly busy", "all content should point towards the value the user can get", "don't overwhelm the user
with numbers", "avoid over-styling". How pages are scored against comparable sites is in `docs/DESIGN-LAB.md`;
what downloads cost is in `docs/BILLING.md`.

## What a visitor wants

A subset of cells, now, to test an idea. In their words: a random handful of the right cells; both sides of a
comparison that is already labelled (healthy and diseased, treated and untreated); and to ask for them in
language instead of learning a portal. They do not want to hear about file formats, pipelines or how many
layers a file has. They care about, in this order:

1. **Speed.** How long from the question to the cells.
2. **Quality.** That every cell passed quality control and the studies are comparable.
3. **Scope.** That the cells they need are probably here.
4. **Access.** That the cells arrive in the tool they already use, with nothing to learn. This one three times.

## Who arrives

| Visitor | Their question | First action |
|---|---|---|
| Bench scientist | "Is there data on my cell type in my disease? Can I check my gene first?" | Types the question; reads the count; compares a few genes without downloading |
| Computational biologist | "Can I get uniformly processed cells for exactly this cohort, in AnnData?" | Types the cohort; narrows it; copies the Python lines |
| Model builder | "Can I pull millions of labelled cells, and what does it cost?" | Reads Speed and "Free to start"; uses the Python path |
| AI assistant or agent | "What is this, and how do I call it?" | Reads the HTML (the content is in it), `/llms.txt`, then the API or the MCP connector |
| Lab lead, reviewer, funder | "Who runs it, how was it made, can we cite it?" | Opens About |

## The home page

**First view.** Like a search engine's: a question as the headline ("What cells do you need?"), one sentence that
says what is being searched, one box, and three questions to try. While the visitor types, the line under the
box answers ("1,438,511 cells in 125 studies"), read with the built-in vocabulary so it costs nothing and comes
back in a fraction of a second. Enter opens the search page. Nothing else is in the view: no second button, no
product picture, no row of statistics. The field of cells behind it is ground, not figure: a few shades off the
page colour, fading out before it reaches the text.

**Below it**, four short sections and the price, each a heading, two or three sentences and at most one figure:

1. *Speed*: "How many cells do you want?" One question asked four ways, with how long each took, measured on
   the live site (`scripts/cells/retrieval-bench.mjs`, dated on the page).
2. *Quality*: "Every cell has passed quality control." Three plain statements; the link goes to About.
3. *Scope*: how many cells, what they are labelled with, and pairs of questions that give both sides of a
   comparison.
4. *Access*: download, Python and R, Claude. No file format is named.
5. *Free to start*: the three steps of `docs/BILLING.md`, in cells.

## The search page (`/search`)

One input holds the whole question. The answer is everything else:

- **What it was read as**, as removable parts ("cell type T cell", "tissue blood"), with a small field to add a
  condition in words ("only female", "not cancer"). Words the atlas does not record are named, not ignored.
- **The count**, large, with samples, studies and the time it took.
- **Narrow it down.** Filters are not a fixed rail of checkboxes: the page shows the fields on which *this*
  answer splits (its cell subtypes, diseases, donors, treatment, sex, life stage, ...), each value with its
  share, most useful fields first, the rest behind "more ways to narrow". One click narrows. A field with one
  value, or only "not recorded", is not offered. As the atlas gains fields they appear here without design work
  (`NARROW_ORDER` in `src/pages/Search.tsx`).
- **Get these cells.** How many, optionally which genes, and one of three forms: files (a zip of standard
  matrix files), Python (the lines the API wrote for this filter), Claude (the connector). With genes named,
  "Compare first" shows the share of cells expressing each gene by cell type in a few seconds: the quick test
  before a download. The panel says what is left of the free allowance.
- **Where they come from**: the studies holding most of the cells, each linking to its page.
- **How far to trust the labels**: the API's own caveats, behind a disclosure.

`/cells` redirects to `/search`.

## The study catalog (`/browse`)

For finding a study, not cells. Same parts as the search page, in the same order:

- **One box** that searches studies (title, keyword, plain English, accession). What the question was read as
  comes back as removable parts, drawn like those on `/search`.
- **Narrow by**: one line of field names (organism, tissue, disease, assay, cell type, year, size, more). A field
  opens in place and offers the values it has under what is already chosen, with how many studies each holds;
  "Other" and "Unknown" come last. There is no rail of checkboxes and nothing is listed until it is asked for,
  so the line stays one line however many fields the catalog gains (`fields` in
  `src/components/browse/Narrow.tsx`).
- **The count and how to look at it** on one line: studies or samples, list or table, sort, export. These are
  words, not boxed buttons.
- **Rows, not cards**: title, one line of what the study is, the start of its abstract, and the conditions it
  compares as plain text ("genotype GRN R493X vs GRN+/+"). What can be done with a row (copy its load line, save
  it, download it) shows on hover or focus on a wide screen and is always there on a phone. Ticking rows brings
  up the bar that loads or downloads them together.

## Rules

- **Simple.** Headings and sentences. No small capitals above headings, no numbered section markers, no box
  around something that does not need one: a section is set apart by its ground or a hairline. One bordered
  thing per page: the search box. One filled button per view.
- **Type** at the sizes comparable sites use: a 44 px headline, 30 px section headings, 16 to 18 px text.
- **Few numbers.** A number appears when it is the answer (the count, a time) and nowhere as decoration.
- **Value, not mechanism.** Formats, pipelines, layers and reference genomes belong on `/about` and `/docs`.
- **Nothing invented.** Every number is live, or measured on the live site and dated. The timings on the page
  are what `retrieval-bench.mjs` recorded; re-run it rather than editing them.
- **An example question is only shown if the atlas answers it now.** `scripts/landing-snapshot.mjs` asks each
  candidate at build time and keeps those the vocabulary fully understands with at least 10,000 cells; contrast
  pairs are kept only when both sides qualify. (On 2026-12-02 "microglia in the aging mouse brain" was not
  fully understood without the model and "pediatric" not at all; the atlas was 99% human.)
- **Colour means something.** Amber is for a warning. A study's conditions are information and are drawn like
  any other label.
- The page's content is in the HTML (`scripts/prerender.mjs`) and reads correctly with JavaScript off.
- axe-core WCAG 2 A/AA: no failures in light and dark, desktop and phone; every link and button at least 24 px.
- One search input per page.
