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

### 4.2 The groups are not disjoint, and that is a product problem

**A sets no disease, so B, C and D all lie inside A.** Comparing A with B compares a set with part of
itself: the 12,420 Alzheimer cells are counted on both sides. As a contrast that is meaningless, and the
"vary from a parent" model walks straight into it — the obvious parent is the broad group, and every
variation of it is a subset.

The fix is a sibling rather than a child. Measured for this purpose:

| group | definition | cells | samples | studies |
|---|---|---:|---:|---:|
| **A′** | microglia, **healthy** human brain | **36,313** | **83** | **19** |
| B | A, but in Alzheimer disease | 12,420 | 43 | 9 |
| C | A, but in Parkinson disease | 1,489 | 30 | 7 |
| D | A, but from brain tumours | 559 | 6 | 1 |

A′ against B, C and D is a real contrast. So the product needs "A, but healthy" or "A excluding the
others" to be as easy to reach as "A, but in Alzheimer disease" — and arguably it should be offered
automatically, since the contrast engine can already tell that the proposed groups overlap.

The mockups state the overlap in the interface rather than hiding it: *"B, C and D each differ from A in
one constraint, and all three lie inside A. D comes from one study, so D against A cannot be separated
from that study."* That second clause matters too — D is one study, so any difference found between A and
D is confounded with that study.

### 4.3 What the three permutations do

| | which group a filter edits | coverage in the rail | table with four groups |
|---|---|---|---|
| **p1 selected group** | one group is in focus; rail heads "Filters for A" with "A choice here changes A only, at once"; the focused row is marked and the sentence carries a hanging letter | fixed-width hairline meter, no numerals, words on hover — cleanest right edge | follows the focus ("Studies in A") |
| **p2 column** | no mode; the rail's right edge carries A B C D columns with a dot where a group holds a value, and you click under the letter you mean | nothing at rest — the columns took the space; sparse filters are paler, words on hover | union of studies with a "Groups" membership column |
| **p3 derivation list** | each group is an editable serif line, "C is A, but in Parkinson disease"; the rail writes a clause into whichever line is open | faint right-aligned figure, "every cell" in words | union with "Show: all four · A · B · C · D" scope links |

**p1 — one group in focus.** The rail heads "Filters for A" and says plainly that a choice there changes
A only. The log axis under the group list is how D at 559 stays visible beside A at 348,738.

![p1, four groups, light](frames/p1_f2.png)

**p2 — groups as columns.** Only the constraints that differ are listed; the shared ones are stated once.
The rail's right edge carries A B C D with a dot where a group holds a value.

![p2, the rail editing group C](frames/p2_f4.png)

**p3 — groups as editable prose lines.**

![p3, four groups, light](frames/p3_f2.png)

Shared across all three: group headings set in the query's serif with more space above, so the five
groups can be found at a glance; a set filter gets a semibold name with its value indented beneath while
unset filters stay regular grey; and **a log axis places A to D across 100 to 1 million**, which is how
four groups three orders of magnitude apart stay legible and D at 559 stays visible.

The variation flow is common too: "vary" on any group starts a copy, the parent can be changed, and the
user states only the delta — typed after a grey "A, but" prefix, read on Return, or clicked in the rail
and applied at once.

p2 deserves a specific note: by listing only the constraints that differ and stating the shared ones once
("Same in all: cell type microglial cell · species Homo sapiens · tissue brain"), it expresses the
contrast directly. That is the most honest about what a comparison is. It is also the busiest, has 18px
click targets, and runs out of rail width at about six groups.

**Advisor's recommendation:** p1, borrowing p3's "is A, but" wording.

### 4.4 On whether a rail click applies immediately

Working assumption, which should be confirmed: **a rail change applies at once while a typed description
waits for Return.** The no-live-filtering rule exists because typed language carries negation, exclusion
and context; a single rail value carries none of that ambiguity. If this is wrong, the rail needs a
visible pending state and an explicit commit.

---

## 5. A defect found while gathering figures, unrelated to the redesign

**An earlier version of this section was wrong and is corrected here.** It claimed the parser silently
returns every species for `mouse microglia`. Both halves of that were false.

The catalog holds **one species**: `organism` has a single value, Homo sapiens, at 100% coverage over
25,833 samples. There are no other species to return. And the drop is not silent — a species word the
atlas does not hold is deliberately dropped and reported, with a note on the reading: *"The atlas holds
Homo sapiens cells only, so 'mouse' (Mus musculus) was not used."* That is correct behaviour.

The gap between `mouse microglia` (531,774 cells) and `microglia from the human brain` (348,738) is the
**brain tissue** constraint, not species. The original note conflated the two.

**What is a real defect**, found in the same pass: the drop consumed one token, so a two-word name left
its second word behind.

| query | parsed as | returns |
|---|---|---|
| `mouse microglia` | cell type; "mouse" shown as not used | 531,774 cells — correct |
| `Mus musculus microglia` | "mus" dropped, then **"musculus" read as `UBERON:0005090` muscle structure** | **0 cells** |

`musculus` is a genuine UBERON synonym of muscle structure, so this was an exact vocabulary match rather
than a misspelling, and nothing in the reading looked wrong. No cell is both muscle and a brain cell, so
the question answered with nothing while the reading said it had understood it. It affects every
two-word name the atlas does not hold: `mus musculus`, `danio rerio`, `fruit fly`.

Fixed in a separate branch, not here: this branch is design only.

Worth keeping the general point, which survives the correction: the read-back sentence this design is
built around would have shown `Muscle structure` in the constraint list, and the user would have caught
in one glance what took an API dump to find.

## 6. Open questions

1. **Exclusion semantics on sparse fields** (§3.3) — the most consequential, because it changes results
   rather than appearance.
2. **Disjoint groups** (§4.2) — whether the product should detect overlapping groups and offer the
   sibling, and how "A, but healthy" is reached.
3. **Does a rail click apply immediately** (§4.4), and if not, what commits it. A single value is
   unambiguous, but a multi-value or range filter such as Genes per cell should commit on close rather
   than per click.
3. **The 26-filter rail does not fit 900px** once a search band sits above it. "Every filter visible" and
   "search dominates" trade off directly.
4. **Per-group table columns** — per-study, per-group figures were never measured, so no mockup draws
   them. Four groups will not fit the current column set; this needs a decision before build.
5. **"(any)"** is still unconfirmed. It most likely means every cell has some value in the field including
   an explicit "unknown", so the filter excludes nobody. The mockups render it as words rather than a
   percentage to avoid asserting a number nobody has checked.
6. **Rail coverage is catalog-wide.** Within a group it would be more useful — "tissue is recorded for
   56% of all cells" matters less than what is recorded inside the cells you are looking at. Not measured.
7. **Mobile** is not addressed in any mockup. The rail needs a collapsed form that does not reintroduce
   the overlay it replaced.

---

## 7. State of related work

`feat/metadata-axes` (PR #205) is **open and unmerged** at the time of writing. It carries the ontology
and search-backend work — the synonym wire this design depends on for type-ahead, the facet-count fixes,
and the `/api/cells` reliability fix. This design branch is cut from `main` and does not depend on it,
but a built version of these mockups would.


---

## 8. The files

Each mockup is one self-contained HTML file with no scripts and no network requests. Open at 1440 wide.

- `round1/` — the three first directions
- `round2/` — the blend; `2-clearing-CHOSEN.html` is the one taken forward
- `round3/` — the three multi-group permutations
- `frames/` — rendered frames, `p1_f1.png` to `p3_f5.png`

The empty state, which is the same idea in all three — the field alone in a band of space nothing else
enters, shown mid-typing to make the point that nothing is applied until Return:

![the empty state](frames/p1_f1.png)

And the dark palette, which follows the operating system with no control on the page:

![four groups, dark](frames/p1_f5.png)

Round-two files hold four frames each (empty and result, light and dark). Round-three files hold five:
empty light, result with four groups light, the moment a group is being varied, the rail editing group C,
and result with four groups dark.

Round three removes the light/dark control: the palette follows `prefers-color-scheme`. The files force
each palette per frame so both can be seen in one document, but the production media query is written
alongside it rather than faked.

**Invented in round three**, listed in each file's comment block: the value label "tumour", the nav words,
and "Undo". Per-study per-group figures were never measured, so no file draws per-group table columns;
the membership marks in p2 are placeholders and are labelled as such.
