# Search page redesign — design exploration, December 2026

Design artefacts only. **No application code changes.** Everything here is a mockup or a note;
nothing in `src/` or `functions/` is touched by this branch.

The owner asked for a cleaner search page: *"I currently don't like the AI-like templating, and would
like a cleaner UI/UX that is more aligned with professionally designed tech company websites… getting
rid of all these bubbles, tags, outlines… easier to interact with, more intuitive, potentially simpler
and yet at the same time also richer."*

Three rounds were run with a design advisor. The owner reviewed each round and chose a direction.

---

## 1. What is wrong with the live page

Walked on 2026-12-18 at 1440×900: empty state, a filter panel, synonym search, a query, comparison mode.

**The page is two design languages fighting.** The parts a data tool is judged on are good — the results
table (dense rows, right-aligned numbers, a Columns control, pagination with a Rows selector), the
footer, and one surface that is *already* in the target style: the "All filters" overlay, which lists
all 26 filters as plain aligned text in five labelled groups with coverage on each line, no pills and no
boxes. It is the best-designed thing on the page and it is hidden behind a "More filters" button.

Against that sits the chrome: a large rounded chat-style input with a circular send arrow, ten pill
buttons with carets, a "Try …" suggestion link, three outlined icon-and-two-lines cards, and a Compare
button carrying a purple-teal gradient A|B badge.

**The error underneath the bubbles.** Set filters and available filters are rendered as the same object,
differing only by fill colour — `Tissue ⌄` and `Tissue: brain ×` are the same pill twice. Those are
categorically different things: a constraint on the result set versus a dimension you could explore.
Conflating them is why the row is hard to read, and why removing the pills is not merely cosmetic —
the two kinds of thing need different homes.

It compounds. With three filters applied the row wraps to two lines and pushes the page down. Turning on
comparison adds a **third tier of pills inside a comparison bar**.

**Smaller faults.** Filter popovers cover the table being filtered. The Cell type panel spends half its
width on the hint "Open a row with › to see what is in it." Each panel carries a "Done" button, implying
a modal commitment a filter should not need. Checkbox semantics invert between surfaces: study rows
arrive pre-checked, filter values arrive unchecked.

**One defect.** Turning on comparison expanded the URL to 45 UBERON ids. That link is not practically
shareable and is close to the 100-value cap `parseWhere` enforces.

**What is rich and unused.** Coverage on every axis (cell type 98%, ancestry 84%, tissue 56%, cell line
6%), which tells a user what is answerable before they spend a click and currently appears only inside an
overlay. And comparison, which returns real set membership — "In both groups · 98", "In A alone · 0",
"In B alone · 144" — the most distinctive capability in the product and the most buried thing on the page.

---

## 2. Round one — three directions

| | bet | outcome |
|---|---|---|
| **A** quiet instrument | persistent left rail of plain-text filters with coverage; nothing floats; comparison as a permanent second row | strongest base |
| **B** command surface | one field is the interface; the parsed query is read back as an **editable sentence** | best single idea |
| **C** catalog view | open on what the catalog contains; filtering is drilling into a known shape | blocked on data |

C could not be judged fairly: distributions *inside* a selection do not exist yet, so its result state is
necessarily thinner than its empty state. It only pays off if facet counts are computed per selection.

---

## 3. Round two — the blend, and the owner's corrections

The owner asked to blend B's command surface with A's quiet instrument, and added:

- *"We should have dark mode and light mode."*
- *"I like the idea of the command surface but would prefer it looks a bit more traditional so it doesn't
  feel like a programming font or interface."*
- *"The search should be the dominant user interaction point and so it is very important to bring the
  user's eyes to that."*
- *"I do quite like a more black-and-white feel, quiet, calm, orderly but not overly structured or
  formatted."*

### 3.1 The functional rule that came out of this round

> *"We shouldn't actually apply search filters until they have typed the entire query as there may be
> context dependencies that don't match 1:1 or positive/negative relationships, exclusion, etc."*

This is a product rule, not a style note, and it killed part of what made the command surface attractive.
A query like "T cells from donors without diabetes" cannot be parsed a word at a time, and a rail that
narrows as you type would show counts for a reading the user did not intend.

So: **nothing is applied while typing** — no filter, no count change, no rail narrowing. Type-ahead
completes a word being typed and is spelling help only. On Return the whole description is parsed and
**shown back as an editable sentence the user can correct before trusting the numbers.** The read-back is
therefore the heart of the page rather than a flourish.

### 3.2 Three variants, and what was learned

- **1, the title** — query as a 44px serif heading. Handled negation best, but **made the machine's
  interpretation the largest text on the page** while the user's own words sat above it in small grey.
  That hierarchy is backwards precisely when the reading is wrong.
- **2, the clearing** — the field held in a band of space nothing else enters. Dominance by isolation.
  The user's words are the heading; the parse is a smaller "Read as" line beneath. **Chosen.**
- **3, the lectern** — field fixed in a top bar. Efficient, but reads as site search.

**Owner's decision:** *"I like blend-2 the clearing… I like the calmness of the design, the minimalistic
styling, and the whitespace."*

### 3.3 The exclusion problem, surfaced by variant 1

"Excluding tumour samples" on a field recorded for **2% of cells** has two legitimate readings:

1. Drop cells recorded as tumour, keep everything unrecorded — the result barely changes.
2. Keep only cells recorded as *not* tumour — 98% of the catalog is discarded.

They differ by nearly the whole result and the phrasing does not distinguish them. Variant 1 wrote it out
as "recorded for 2% of cells. Cells with no record are kept" with a link offering the other reading.

**This is unresolved and needs a decision.** It is the same class of error as inferring `none` from absent
perturbation rows: absence quietly being read as a value.

---

## 4. Round three — multi-group permutations

Owner's further corrections:

- Theme **follows the operating system**; no toggle, no prompt. Driven by `prefers-color-scheme`.
- The **filters rail needs better styling** — the one part of the chosen direction he did not like.
- **Several groups, each defined as a variation on another** — "C is A, but in Parkinson disease".
- When changing a filter, the user must be able to **say which group it applies to**.

### 4.1 Groups used, all measured on the live API 2026-12-18

| group | definition | cells | samples | studies |
|---|---|---:|---:|---:|
| A | microglia, human brain | 348,738 | 770 | 98 |
| B | A, but in Alzheimer disease (`MONDO:0004975`) | 12,420 | 43 | 9 |
| C | A, but in Parkinson disease (`MONDO:0005180`) | 1,489 | 30 | 7 |
| D | A, but from brain tumours | 559 | 6 | 1 |

The span — 348,738 down to 559, three orders of magnitude — is a deliberate test. Four groups that far
apart must all stay readable, and no bar may render D as nothing.

This also connects to existing capability: the contrast engine already computes what differs between two
groups and flags what is confounded, so "C differs from A only in disease" is a statement the product can
actually make rather than a design fiction.

### 4.2 On whether a rail click applies immediately

Working assumption, which should be confirmed: **a rail change applies at once while a typed description
waits for Return.** The no-live-filtering rule exists because typed language carries negation, exclusion
and context; a single rail value carries none of that ambiguity. If this is wrong, the rail needs a
visible pending state and an explicit commit.

---

## 5. A defect found while gathering figures, unrelated to the redesign

The natural-language parser **does not resolve "mouse" to an organism**, and mis-parses "Mus musculus".

| query | parsed as | returns |
|---|---|---|
| `microglia from the human brain` | cell type + organism Homo sapiens + tissue brain | 348,738 cells · 98 studies |
| `mouse microglia` | **cell type only — no organism** | 511,553 cells · 242 studies, every species including human |
| `Mus musculus microglia` | tissue `UBERON:0005090` (**muscle**) | 0 cells |

`CLAUDE.md` states organism is a hard filter that must come from explicit species words. "mouse" is as
explicit as it gets, and the failure is silent: the user gets human data back and nothing says so.

Not fixed on this branch — it is application code and this branch is design only.

Worth noting that the read-back sentence proposed above would have caught it: the user would have seen a
sentence with no species in it.

---

## 6. Open questions

1. **Exclusion semantics on sparse fields** (§3.3) — the most consequential, because it changes results
   rather than appearance.
2. **Does a rail click apply immediately** (§4.2), and if not, what commits it.
3. **The 26-filter rail does not fit 900px** once a search band sits above it. "Every filter visible" and
   "search dominates" trade off directly.
4. **Per-group table columns** — per-study, per-group figures were never measured, so no mockup draws
   them. Four groups will not fit the current column set; this needs a decision before build.
5. **"(any)"** is still unconfirmed. It most likely means every cell has some value in the field including
   an explicit "unknown", so the filter excludes nobody. The mockups render it as words rather than a
   percentage to avoid asserting a number nobody has checked.
6. **Mobile** is not addressed in any mockup. The rail needs a collapsed form that does not reintroduce
   the overlay it replaced.

---

## 7. State of related work

`feat/metadata-axes` (PR #205) is **open and unmerged** at the time of writing. It carries the ontology
and search-backend work — the synonym wire this design depends on for type-ahead, the facet-count fixes,
and the `/api/cells` reliability fix. This design branch is cut from `main` and does not depend on it,
but a built version of these mockups would.
