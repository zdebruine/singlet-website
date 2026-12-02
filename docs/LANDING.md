# Landing page: who arrives, what they need, and in what order

The home page is written for someone who has never heard of singlet.bio. They arrive from a talk, a colleague's
Slack message, a paper's methods section, a search result or an AI assistant's answer. More and more often the
first reader is the assistant itself: a program fetching the page on someone's behalf. We assume about 15 seconds
in the first view and 15 to 30 more for the rest of the page.

How the page is scored against comparable sites, and how to re-run that scoring, is in `docs/DESIGN-LAB.md`.

## Who arrives

Six kinds of visitor, in the order the page serves them. For each: where they come from, the question in their
head, what would make them leave, the evidence they need, and the one action the page offers them.

| | Visitor | Arrives from | Their question | Leaves if | Evidence they need | First action |
|---|---|---|---|---|---|---|
| 1 | **Bench scientist** (grad student, postdoc, PI in biology or medicine) | A colleague's link, a talk, a web search for a tissue or disease, an assistant's answer | "Is there single-cell data on my tissue, cell type or disease? Can I check my gene before I spend money on an experiment?" | They meet pipelines, file formats, accounts or fees before an answer | Studies in their tissue, sample metadata they recognise, a sign the data is sound | Type the question in the search box |
| 2 | **Computational biologist** (core facility, dry lab, methods developer) | A methods section, GitHub, PyPI, a forum thread | "Is this one more portal of author-processed matrices, or is it realigned? With what reference? What is in the file?" | The processing is not stated, or loading needs a new toolchain | One pipeline from raw reads, reference and annotation named, QC rules, layers in the file, licence, citation | Copy `pip install singlet` and the load line |
| 3 | **Model builder** (foundation models, virtual-cell work, in a lab or a company) | A preprint, a dataset index, the "AI-ready" line | "Can I train on tens of millions of uniformly processed cells, stream them, and use them commercially?" | Scale, labels or licence are unclear | Cell count, uniform processing, per-cell labels, range reads, Croissant metadata, CC0 | Read the format and the API |
| 4 | **AI assistant or agent** (Claude, ChatGPT, Cursor, a crawler) | A user's prompt, a tool directory, `llms.txt` | "What is this site, is it suitable, and how do I call it?" | The page is empty without JavaScript, or the API is not discoverable | Content in the HTML, structured data, `llms.txt`, the MCP address, documented endpoints | Fetch `/`, `/llms.txt`, then call the API or connect over MCP |
| 5 | **Lab lead or data manager** deciding whether to adopt it | A recommendation from someone in group 1 or 2 | "Who runs this, will it last, can we cite it, what is left out?" | No institution, no governance, no known-issues list | Custody (GVSU), licence, changelog, known issues, citation text | Open About |
| 6 | **Reviewer, funder, journalist, collaborator** | A grant, a paper, a talk | "What is it, how big, how open?" in thirty seconds | The first view does not say | The headline, four numbers, CC0 | Read the first view and leave satisfied |

All of them are short on time, most are at public institutions with no budget for a subscription, and all are
careful about provenance. Groups 1 and 2 are most of the human traffic; group 4 is growing fastest and is the one
the old page served worst (it received an empty page).

### What each visitor must be able to do, ranked

1. Find out whether data exists for their biology (search, or a tissue or cell-type bar).
2. Judge whether it can be trusted (how it was processed, quality control, what is left out).
3. Get it into their tool (Python, R, Claude).
4. See what a file holds beyond gene counts.
5. Learn who runs it, the licence and how to cite it.
6. Reach it from a program (API, MCP, metadata).

## What each part of the page must do

**First view, about 15 s.** Three answers, in reading order, without scrolling on a laptop:
1. *What is it?* The headline, "AI-ready single-cell data, reprocessed from every read", and a line that names
   GEO, raw reads and one pipeline.
2. *What do I do?* One search box with a real example and a labelled button: the only filled button in the view.
   Browse and the three tools sit below it as quieter choices.
3. *Is it real?* A picture of the product made from real records (a question the atlas answers today, the
   first study it finds with its real cell counts, the line that loads it), and four live numbers: studies,
   samples, cells, tissue groups.

**Rest of the page.** One claim per section; each has a title that carries the message and one figure a
non-specialist can read. A section nav stays under the header and marks where the reader is.
1. *Three ways in*: a card each for bench scientists, computational biologists, and assistants and agents, with
   that visitor's next step (search, the install line, the connector address).
2. *It is easy*: Python, R and Claude tabs with the load line, beside what comes back for one real study.
3. *Coverage*: studies by tissue (each bar opens Browse) and studies by the cell types found in them.
4. *Layers*: six drawings, one per layer of a sample, and the per-cell labels.
5. *Method*: the seven pipeline steps, then the quality-control rules and the sample funnel (what passed, never
   what failed).
6. *Format*: the size of one count matrix in six formats (published benchmark), and what a request fetches at
   each level (sizes measured on the example study at build time).
7. *Search*: the lead question becoming filters, with the number of studies it finds and the first three.
8. *Why reprocess*: a supplementary file on GEO against the same study here.
9. *Get started*: web app, Python, R, Claude. One tab open at a time.
10. *Questions*: seven short answers (also published as FAQ structured data).
11. A last call to action that returns to the search box, with CC0 / no account / Python, R and Claude.

## Rules
- Every number is live from `/api/stats` or `/api/facets`, is a real record or a size measured on one
  (`src/lib/snapshot.ts`, with the date shown), or is a published benchmark that the page names. Nothing is
  invented, including in drawings that look like data.
- An example question is only shown if the atlas answers it now. `scripts/landing-snapshot.mjs` runs each
  candidate against the live search at build time and keeps those that find at least 10 studies with the first
  results in the organism and tissue asked for; the first of them leads the page. Add candidates there, in order
  of preference. (On 2026-12-02 "microglia in the aging mouse brain" found 2 studies, neither of them mouse, and
  "mouse embryo development" found none; the atlas was 99% human.)
- Short, factual copy. No "best" or "revolutionary"; the numbers and the figures make the case.
- One search input per page (the hero). Other calls to search scroll back to it.
- One filled button in the first view. Everything else is outlined or a text link.
- The page's content is in the HTML (`scripts/prerender.mjs`), with one visible `h1`, a clean heading outline,
  structured data, and links a program can follow. It must read correctly with JavaScript off.
- Artwork is inline SVG in the language of the logo (square cells, one lit), coloured from tokens so it follows
  light and dark. No stock imagery. The lit cell is the full stop of every headline and marks each numbered
  section in a row of cells; keep both when adding a section (`SectionHead`, `Stop` in
  `src/components/landing/sections.tsx`).
- Motion is quiet and never carries meaning; none with `prefers-reduced-motion`.
- Passes axe-core WCAG 2 A/AA with no failures in light and dark, at desktop and phone width; every link and
  button is at least 24 px on a side.
- Works at phone width with no horizontal scroll.
