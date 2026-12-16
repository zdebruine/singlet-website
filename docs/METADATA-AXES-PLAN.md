# Metadata axes: one question per filter, every axis an ontology

State on 2026-12-16, against `origin/main` at 8e69cc3 and the live atlas (157,215,367 cells, 23,034 samples,
3,144 studies). Written after the owner's review of the search page. This is a plan, not code.

The goal, in the owner's words: every filter carries unique, non-overlapping information; every filter has a
clear set of categories and, where one exists, an ontology shown to the user; every filter has a
documentation page saying how the value is called and how well; annotations are as detailed as possible while
staying accurate.

## 1. What `/search` offers today

23 panels. The tag under each heading already says where the value comes from, in three classes: *from
expression*, *from reads*, *from GEO*.

| # | Panel | Tag | Ontology on the backend | Shown as | Coverage (cells) |
|---|---|---|---|---|---|
| 1 | Cell type | from expression | CL + Cellosaurus | **tree** | 98% † |
| 2 | Tissue | from GEO | UBERON | flat list | 55% |
| 3 | Organ | from GEO | UBERON | flat list | 53% |
| 4 | Disease | from GEO | MONDO + PATO | flat list | 16% |
| 5 | Species | from GEO | NCBITaxon | flat list | 100% |
| 6 | Sex | from reads | PATO | flat list | 94% |
| 7 | Age | from GEO | — (number) | slider | 17% |
| 8 | Donor | from GEO | — | flat list | 16% |
| 9 | Sample source | from GEO | — | flat list | 72% |
| 10 | Perturbation | from GEO | — | flat list | 38% |
| 11 | Perturbation type | from GEO | — | flat list | 37% |
| 12 | Agent | from GEO | ChEBI / PR / NCBITaxon / Ensembl | flat list | 23% |
| 13 | Control kind | from GEO | — | flat list | 37% |
| 14 | Tumor sample | from GEO | — (GDC enum) | flat list | 2% |
| 15 | Cell line | from GEO | Cellosaurus | flat list | 6% |
| 16 | Sorted population | from GEO | CL | flat list | 22% |
| 17 | Ancestry | from reads | HANCESTRO | flat list | 88% |
| 18 | Development stage | from GEO | HsapDv / MmusDv | flat list | 17% |
| 19 | Assay | from reads | EFO | flat list | 100% |
| 20 | Assay as stated | from GEO | — | flat list | 99% |
| 21 | Chemistry | from reads | — (own codes) | flat list | 100% |
| 22 | Cells or nuclei | from reads | — | flat list | 85% |
| 23 | Year | from GEO | — (number) | slider | 95% |

Coverage is `/api/cells/fields`, the share of cells carrying a value.

**The first finding is not a missing ontology — it is a hidden one.** Eleven panels are already bound to a
public ontology on the backend (UBERON, MONDO, PATO, HsapDv, MmusDv, EFO, CL, HANCESTRO, Cellosaurus, ChEBI,
Ensembl, NCBITaxon). Only cell type renders as a tree with its ids. Every other one is flattened to a list of
labels, so the user sees neither the hierarchy nor the identifier, and cannot tell that "blood" in Tissue and
"blood" in Organ are the same UBERON term.

The page already has the tree renderer this needs: `Panel`'s `tree` mode and `kidsOf` in
`src/components/find/parts.tsx:294,391`, used today only for cell type.

## 2. Where two panels carry the same information

Four of these are not judgement calls. The code computes one field from the other, so the second panel adds
no information at all.

| Panel | Is computed from | Rule | Verdict |
|---|---|---|---|
| **Donor** (healthy / diseased / not recorded) | **Disease** | healthy when the disease term is `normal`, diseased when it is a MONDO term, not recorded when there is none (`DocsLabels.tsx`, "Donor") | Zero information. Live counts agree exactly: Donor healthy 7.6M = Disease normal 7.6M. Fold in. |
| **Organ** | **Tissue** | the organ-level UBERON term containing the tissue, from one fixed list | Zero information. One UBERON axis, two depths. Merge. |
| **Chemistry** | — | the detected chemistry code | **Assay** is the EFO term *of* that code. Identical counts across all values. One axis; the code is the id. |
| **tissue_type**, **sample_kind** | **Sample source** | both computed from it for CELLxGENE compatibility | Already not shown as panels. Keep as API views only. |

Three more overlap by construction rather than by rule:

- **Age and Development stage** both come from the record's age and life-stage fields, both at 17% coverage.
  Stage is placed from the age when there is one, and from life-stage words when there is not. They are two
  renderings of one fact, except at the edges: prenatal samples have a stage and no age in years.
- **Perturbation, Perturbation type, Agent and Control kind** are four views of one row-level structure that
  already exists: one row per agent applied to a sample, each with a type from a closed list of 19, an agent
  (ChEBI compound or Ensembl gene), dose and time in UO units, and a role (perturbed, or vehicle / untreated /
  mock / non-targeting / wild-type control). The data model the owner asked for is already built. It is the
  presentation that flattened it into four sibling panels, and the flattening is what makes toggling one
  silently narrow another.
- **Sorted population and Cell type** share an ontology (CL) but answer different questions: what the
  experimenter selected, and what the pipeline called. Both are worth keeping, and they should look like one
  ontology used twice rather than two unrelated lists.

**Tumor sample** (2% coverage) overlaps Disease in a softer way: the cancer itself is the MONDO term and the
site is the UBERON term, so this axis carries only the sample's role in the tumour (primary, metastatic,
recurrent, adjacent normal). That is genuinely its own question. Its value list needs fixing though: "tumor"
2.3M and "primary tumor" 277k are not disjoint categories.

## 3. The provenance classes a user needs to see

"From GEO" currently covers everything from a verbatim copy to a model-assigned term. That is the distinction
the owner is asking for, and it is the difference between a value a user can cite and one they should check.
Proposed classes, one per value, carried in the API and shown in the UI:

| Class | Meaning | Example today |
|---|---|---|
| `stated` | the authors' own words, kept verbatim | Assay as stated |
| `matched` | an authors' value mapped to an ontology term by exact label or synonym | most Tissue, Disease |
| `tabled` | mapped through a reviewed table of written values | disease abbreviations (IPF, AML) |
| `model-reviewed` | mapped by a model, the mapping checked by a person | the rarer tissue and agent mappings |
| `model-candidate` | assigned by a model, not yet checked | curated study designs ("candidates until confirmed") |
| `measured` | computed from the reads or the expression | Sex, Ancestry, Assay, Chemistry, Cells or nuclei, Cell type |
| `derived` | computed from another field by a fixed rule | Organ, Donor, tissue_type, sample_kind |

Two rules follow from this table. A `derived` value should never get a panel of its own — that is exactly the
redundancy test. And a `model-candidate` value should never be mixed into a facet count without being marked,
because a user reading "1.5M cells" cannot tell that some of them are guesses.

## 4. The target: 23 panels become 13 axes

Each axis answers one question, and no axis is computable from another. Names and value spaces follow
CELLxGENE Discover schema 7.1.0 wherever it has one (§14.1), so that alignment is a rename rather than a
migration later.

| Axis | Ontology | The question | Absorbs |
|---|---|---|---|
| Cell type | CL, Cellosaurus under `cultured cell` | what the cell is | — |
| Sorted population | CL | what the experimenter selected | — |
| Anatomy | UBERON, one field with curated roll-up panels | where in the body it came from | Tissue + Organ |
| Material | CELLxGENE `tissue_type` enum, Cellosaurus at the leaf | what the material was | Sample source + Cell line (+ `tissue_type`, `sample_kind` as API views) |
| Disease | MONDO, `PATO:0000461` for normal | the donor's condition | Disease + Donor |
| Tumour role | GDC enum, values made disjoint | the sample's role in a tumour | Tumor sample |
| Life stage | HsapDv / MmusDv `part_of` tree, numeric age as a refinement inside a node | how old the donor was | Age + Development stage |
| Sex | PATO | — | — |
| Ancestry | HANCESTRO + AfPO | — | — |
| Species | NCBITaxon | — | — |
| Perturbation | 3 levels: status → modality → agent id (§14.5) | what was done to the sample | Perturbation + Perturbation type + Agent + Control kind |
| Assay | EFO tree | how it was measured | Assay + Chemistry |
| Cells or nuclei | CELLxGENE 3-value enum | what was put through the machine | — |
| Year | number | — | — |

That is 14 rows for 23 panels, because two of the merges in section 2 were wrong on closer reading and one
axis has to stay:

- **Cells or nuclei stays its own axis.** It looked like a property of the assay, and for about half of
  assays the CELLxGENE spec does determine it from the assay term. But it is the one preparation property EFO
  does not encode, which is exactly why CELLxGENE carries it separately. Derive it where the assay determines
  it; infer from text only where the assay permits both.
- **Cell line cannot be a tree.** `cellosaurus.obo` contains zero `is_a` axioms (§14.4). It is a searchable
  leaf space with categories, sitting under Material, not a drill-down hierarchy.

**Assay as stated** leaves the filter rail. It is not a property of the sample; it is a disagreement between
the record and the reads, which belongs on the study page and in a QC view where that disagreement is the
point — and it is a free consistency measurement (§15.3).

**Study design** (`design_factor`, `design_level`, `design_role`, `contrast_group`) should *gain* a panel, at
90-92% coverage, marked `model-candidate` (§12.9).

### Why Material absorbs Cell line rather than the other way round

Sample source already answers "what was this": tissue, organoid, stem cell line, cell line, xenograft, primary
culture. Cell line answers "which line" and only has a value when source is a line (6% coverage). As a panel
of its own it looks like a filter that mostly has no data; as the leaf level of Material it is a drill-down
that always makes sense. The same argument puts Anatomy's organ level above its tissue level rather than
beside it.

## 5. What each filter's documentation page must say

`/docs/labels` already has a section per field, and the method text is good. What no section has is a number.
Each section should end with the same five lines, generated from data rather than written:

1. **Source** — which GEO fields, or which pipeline step.
2. **Method** — the provenance classes above, with the share of values in each.
3. **Coverage** — cells, samples and studies carrying a value, and what "not recorded" means for this field.
4. **Measured accuracy** — against a held-out, hand-labelled gold set: agreement, and the confusion worth
   knowing. With the date and the sample size.
5. **Known failure modes** — in the field's own words.

The repository already has the machinery for line 4 but points it elsewhere. `public/data/benchmarks/` holds
22 capabilities on a versioned schema with gating metrics and pass/fail, covering the **pipeline**:
gene counts, alignment, cell calling, cell type, chromosomal sex, HTO, junctions, non-host reads,
spliced/unspliced, download. **No curation field has one.** Tissue, Disease, Age, Sample source,
Perturbation, Cell line, Tumour, Sorted population and Development stage — every axis derived from GEO text —
are published with no measured accuracy at all.

Two of the measured axes are thin too. Of the 22 capabilities, `genetic-ancestry` is **missing** and
`chromosomal-sex` is **incomplete** — the two "from reads" labels the search page offers as facts. `cell-type`
is present and carries the only agreement numbers the site quotes (compartment 0.84, lineage 0.75, cell type
0.43, subtype 0.32, on 16 studies of an earlier release, never remeasured).

The index's `overall: "fail"` is a strict gate, not a verdict — `gex-counts` reads "fail" while passing 36 of
44 metrics — but a user cannot tell that from the word, and the docs link to it as "Full results". The
word shown should say how many gates passed.

That is the gap worth closing first, because it is the one a reviewer will ask about, and because it is
cheap: the fields are already extracted with the evidence text stored next to them.

### The gold set

One sample of samples, hand-labelled once, reused by every curation field and every later model:

- 1,000 samples, drawn stratified by study (never more than 2 per study) so no large study dominates, and
  stratified by whether each field is currently filled.
- Labelled from the GEO record alone, by a person, blind to what the pipeline called.
- Frozen, versioned, and held out of every rule change and every model that follows.
- Published as `public/data/benchmarks/curation-*.json` on the existing schema, so each field gets the same
  pass/fail treatment as the pipeline capabilities.

For a field at 55% coverage, two numbers matter and they are different: of the values we filled, how many are
right (precision), and of the records that state the fact, how many did we fill (recall). "Not recorded" is
only honest when recall is measured.

## 6. Closing the "not recorded" gaps, cheapest first

Measured against the live atlas on 2026-12-16. Order matters: a rule fix is worth more than a model when the
evidence is already in the record and a rule declined to read it.

### 6.1 Sample source: 11.2M cells already carry the evidence

43.1M cells (6,553 samples, 1,055 studies) have no material class. Of those, **11.2M cells in 1,698 samples
already have an anatomical term**. The material rules require "a tissue, organ or source field naming a
tissue, with no word anywhere for culture, in vitro or differentiation" before a sample is called tissue, so
these samples have anatomy but something blocked the last rule. No sample with no source carries a cell line.

That is a rule review, not a model: read 50 of those 1,698 records, find which guard is firing, and decide
whether it should. It is the single largest recoverable block on the page.

### 6.2 "Normal" is a recall problem, not a controls problem

The owner asked whether "normal" (7.6M cells) includes controls from perturbation studies. It does not:

| | Cells | Samples | Studies |
|---|---|---|---|
| Any control role (untreated, wild-type, vehicle, mock, non-targeting) | 27,146,099 | 3,900 | 1,047 |
| … of which disease = normal | 756,274 | 118 | 32 |
| … of which disease = a MONDO disease | 2,008,513 | 323 | 54 |
| … of which the material is a cell line, stem cell line or organoid | 9,741,145 | 1,222 | 435 |

So 24.4M control cells carry no disease term at all. But **a control role is not evidence of a healthy
donor**, and treating it as such would be wrong three ways: 9.7M of those cells are cell lines and organoids,
where "normal donor" is a category error; an untreated control in an IPF study is a *diseased* donor's
untreated sample (2.0M cells are exactly that); and the role describes what was done to the sample, not who
the donor was.

The honest lever is recall on the records that do say it. Today healthy is read "only from explicit words
such as 'healthy donor'", and "a bare 'control' or 'normal' counts only under a disease key". Measuring how
many records state non-disease in a form the rules decline (normal tissue, non-diseased, unaffected, control
subject, healthy volunteer) is the gold set's job, and it is the number that says whether 7.6M is a curation
failure or the truth about GEO.

A second, defensible source: CELLxGENE and HCA publish donor disease status for studies that are also in this
catalog. Agreement there is both a recall measurement and a way to fill.

### 6.3 Cells or nuclei: 23M cells sit in the ambiguous band

22,991,123 cells (3,191 samples, 843 studies) are uncalled. The call is a threshold on intronic read share,
with the GEO record breaking ties only when it says nuclei. Samples between the marks are left uncalled.

This is the one gap on the page that is genuinely a classifier problem and a well-posed one: the label is
binary, the feature is continuous and already computed, the confound (chemistry, 3' vs 5') is known, and
thousands of confidently-called samples on either side are training data. It should be built as a calibrated
classifier that abstains, reporting a probability rather than replacing the threshold with a different
threshold.

Note also that **"na" is not a gap**: 628k cells, exactly the Visium count. Spatial samples are neither cells
nor nuclei. It should be labelled "not applicable (spatial)" so it reads as an answer rather than a failure.

## 7. Perturbation: the structure exists, the presentation lost it

The owner asked for a three-level ontology — treated / control / genetic at the top, type in the middle,
agents at the leaves — and for specific genetic perturbations rather than vague labels. **Both already exist
in the data.** Each sample carries one row per agent, with a type from a closed list of 19, an agent bound to
ChEBI or Ensembl where one matched, dose and time in UO units, and a role. A double knockout is two rows.

What the page does with that structure is the problem. Four sibling panels (Perturbation, Perturbation type,
Agent, Control kind) each project the same rows onto one column, which is why toggling one moves the others.
One nested panel — role → type → agent — removes three panels and the coupling at once.

Three data problems are visible in the values themselves, measured 2026-12-16:

1. **"other" is the largest type**: 19.5M cells, ahead of natural genetic variant (14.3M) and small molecule
   (10.2M). A closed list whose biggest bucket is "other" is not yet a closed list. Those rows should be read
   and the list extended until "other" is a tail.
2. **The panel shows the evidence string, not the matched term.** 30 of the top 40 agents have an ontology id,
   yet the labels read "retinoic acid at day 12", "durvalumab (anti-PD-L1" (truncated), "nucleoside
   analogues" (a class, not a compound), "CD3/CD28" (two agents in one string), "APOE E3/E3" (a genotype, not
   an agent). Dose and time have their own fields already. The label shown should be the term's label, with
   the authors' string kept as the evidence behind it.
3. **Genetic perturbations are under-typed**: CRISPRko 0.7M, CRISPRi 0.3M, base editing 0.1M, while "natural
   genetic variant" holds 14.3M. The gene-level identifier is supported (`ENSG…`, as GRN shows); the gap is
   how often it is filled, which is a recall question for the gold set.

On the owner's suggestion that samples with no control kind are "effectively controls": they are not. A
sample with no perturbation rows is a sample from a study that is not a perturbation experiment, which is a
different statement from "untreated control" and should not be folded into one. The panel is right to have no
"not recorded" — but the 97.2M cells outside it need a name in the UI ("not a perturbation study") so that
filtering on controls does not look like it is losing data.

## 8. Ancestry

Today: 88% of cells carry a call; 18M are "not called"; the values include both "admixed" and "Latin American
/ admixed", which are not the same kind of statement.

Two cautions before any plan here:

- **The method on record may be stale.** `docs/DENSE-METADATA.md` (2026-10-20) describes a maximum-likelihood
  call over five continental populations from 50 ancestry-informative SNPs, pooled across all cells of a GSM,
  and notes that most human studies then had no genotype layer at all. Coverage is now 88%, so the pipeline
  has moved on and that document no longer describes what is served. **Fixing that description is a
  prerequisite** for everything below: the ancestry docs page currently cannot be trusted.
- **50 markers will not carry an admixture embedding.** The NMF idea the owner describes — components that
  behave like genetic proportions, with distance in the embedding meaning ancestral similarity — needs
  thousands of markers, not dozens, to resolve anything finer than continental groups. Whether it is feasible
  depends entirely on how many sites the current pipeline genotypes, which must be established first.

If the marker count supports it, the right shape is: keep HANCESTRO terms as the filter (users search terms,
not embeddings), and publish per-sample proportions as a vector alongside, so "admixed" becomes a reported
mixture rather than a bucket. A "most similar samples" feature follows from the vector for free.

On publishing: per-sample ancestry proportions are a summary statistic, not genotypes, and the catalog already
treats called ancestry as public while keeping raw genotype inputs private. A proportion vector sits on the
public side of that line by the same reasoning. The real question is not the embedding but **re-running**: the
18M uncalled cells need the pipeline re-run on those samples, which is campaign work and must be scoped
against compute, not decided here.

## 9. Life stage and age are one axis, measured

| | Cells | Samples |
|---|---|---|
| Age in years | 25,807,913 | 3,798 |
| Development stage | 26,062,295 | 3,826 |
| Both | 25,748,282 | 3,793 |
| Stage but no age | 314,013 | 33 |

**Development stage adds 314k cells beyond age — 1.2% of its own coverage.** The rest is the age restated as
an ontology term, which the value list shows plainly: below "adult stage" (14.25M) and "late adult stage"
(7.62M) sit "60-year-old stage" (633k), "63-year-old stage" (580k), "71-year-old stage" (560k) and so on.
The panel is a tree flattened into a list, with ancestors and their own descendants side by side, each
counting some of the same cells. That is why it reads as noise.

The fix is the owner's: one **Life stage** axis, the HsapDv/MmusDv tree shown as a tree, with the numeric age
as a refinement inside the selected node rather than a second panel. Prenatal samples, which have a stage and
no age in years, stop being a special case — they are simply nodes on the other side of birth.

Each sample should be placed at the most specific node its evidence supports, and no deeper: a record saying
"adult" gets `adult stage`, not a guessed year.

## 10. What showing the trees actually costs

The server already knows every hierarchy: ontology filters "match a term and every descendant", and
`atlas-cube.ts:68` builds an ancestor list per cell type from `facts.ancestors`. The hierarchy is not shipped
to the page for anything else. The cube wire carries

- `cell_types: { id, label, parent, depth }[]` — a full tree, and
- `terms: Record<string, [string, string][]>` — id and label only, flat, for every other ontology field
  (`src/lib/cube.ts:18,20`).

So the whole "show a clickable ontology" ask reduces to one change: give `terms` the same `parent` index
`cell_types` has, from the ancestors the server already holds. Six axes (Anatomy, Disease, Life stage, Assay,
Sorted population, Agent) then render with the tree component that exists, and the merges in section 4 become
display decisions rather than data migrations.

Rough order of work, each independently shippable:

1. `terms` carries parents; one axis (Anatomy) renders as a tree and absorbs Organ. Proves the shape.
2. Donor panel removed; Disease documents the `normal` term. Life stage absorbs Age.
3. Perturbation becomes one nested panel; agent labels switch to the matched term's label.
4. Assay absorbs Chemistry and Cells or nuclei; Assay as stated moves to the study page as a QC comparison.
5. Material absorbs Cell line; Tumour role values made disjoint.
6. Provenance class per value in the API and a marker in the UI.
7. The gold set, then a measured-accuracy block on every `/docs/labels` section.

Steps 1-5 are presentation over data that already exists. Step 6 needs a column. Step 7 is the only one that
needs new human work, and it is the one that makes the rest defensible.

## 11. One benchmark is already available for free

Sorted population and Cell type are bound to the same ontology and answer adjacent questions: what the
authors enriched for, and what the pipeline called. Where a sample states its gate, the called types can be
checked against it with no hand labelling at all. Measured on the live atlas, 2026-12-16:

| Sorted gate | Cells in sorted samples | Called that term or finer | Agreement |
|---|---|---|---|
| T cell (CL:0000084) | 5,632,262 | 5,002,730 | 88.8% |
| leukocyte (CL:0000738) | 23,915,351 | 21,335,700 | 89.2% |
| pluripotent stem cell (CL:0002248) | 1,137,323 | 0 | 0% |

The last row is not noise and not a bug in the measurement: 1,075,741 of those cells (94.6%) are called
`cultured cell` (CL:0000010). The labeller was trained on primary tissue and routes cultured material to that
branch, which the docs already say; this puts a number on it.

This is a consistency check, not accuracy — a sorted gate is a sample-level claim and no sort is pure, so
agreement below 100% is expected and some of the disagreement is the authors'. But it is a real measurement,
it covers 24M cells, it costs nothing, and it can run on every release. It belongs on `/benchmarking` as
`curation-sorted-agreement` and on `/docs/labels#cell-type` as the second number beside the 16-study
agreement figure.

It also shows what the gold set in section 5 is for: this method can only check the axes where two
independent sources exist in the catalog. For Tissue, Disease, Age and Sample source there is no second
source, so accuracy there needs the hand-labelled set and nothing else will substitute.

## 12. Defects found while auditing

These are not design questions. Each is a wrong number or a wrong behaviour on the live site today, and most
are small fixes. They are listed before the ontology work because an ontology laid over bad counts is worse
than no ontology.

### 12.1 The field catalog understates cell type by 38.5M cells

`/api/cells/fields` computes coverage by summing the `cell_type` facet (`http.ts:351-354`), but that facet is
`.slice(0, 100)` (`query.ts:770`). It reports 114,322,898 cells / 73.6%. The true figure is
155,427,748 − 2,617,448 unknown = **152,810,300 cells, 98.3%**. The endpoint that describes the vocabulary to
assistants and clients is wrong about its most important field, and understates it by a quarter.

† The coverage column in section 1 is read from this endpoint, so every figure there inherits its limits.
Cell type is corrected above; the others are the facet-sum and should be re-derived once 12.2 is fixed.

### 12.2 Facets silently drop the "not recorded" bucket

For any field with 40 or more values, the none-row is appended *after* sorting and then cut by
`.slice(0, TOP)` (`query.ts:803-806, 840-843`, `TOP = 40`). Live, this hides the gap for tissue, disease,
development stage, cell line, sorted population, perturbation agent, donor id, design level and contrast
group.

The consequence is the opposite of a rounding error: an assistant or script reading facets to judge how
complete a field is concludes there is **no** missing data, when tissue is 44.9% missing. The none-row must
be exempt from the cut.

### 12.3 The Perturbation panel contradicts the rows beneath it

`perturbationSummary` returns `null` when a sample's only perturbed rows are `natural genetic variant`: the
type is in `GENETIC_PERTURBATIONS` so it fails the "treated" test, and it is explicitly excluded from the
"genetic" test (`ontology-fields.ts:260-265`). The sample then falls back to whatever the legacy
`sample_property` held (`sample-facts.ts:302-305`).

Measured: within `perturbation_type=natural genetic variant` (14,297,011 cells, the second-largest type in
the atlas), the Perturbation panel reads control 7,416,587 / not recorded 3,637,377 / treated 2,207,539 /
genetic 1,035,508, while `perturbation_role` in the same selection says perturbed 7,116,102. **About 3.9M
cells carry a perturbed row and show as control or not recorded.** A user filtering for controls gets
perturbed cells.

Related: one sample can match both `perturbation=treated` and `perturbation=control`, because the mask is a
bitwise AND over a bitmask `sample_property` can set more than one bit in. And `?perturbation=unknown`
answers HTTP 400 while every sibling enum accepts it — the one field whose 62% gap cannot be queried.

### 12.4 Sex has no "not called" row

Live: male 85,366,434 / female 60,189,200 / ambiguous 9,872,114, and no unknown bucket. `fields` counts
ambiguous as *not covered* while the page shows it as a value, so the same 9.87M cells are a value in one
place and a gap in the other. They also mix genuinely ambiguous cells with cells that had no signal. These
are two different statements and need two rows.

Sex also loses its PATO ids at the cube boundary (`cells/cube.ts:179`) while ancestry keeps HANCESTRO ids on
the next line.

### 12.5 "Disease: not recorded" does not mean "no disease"

Of the 3,232,951 cells in samples typed as tumour (tumor, primary tumor, metastatic, recurrent), **76% have
donor status "not recorded"** and only 776,872 read as diseased. A tumour sample usually carries no MONDO
term. Any filter or documentation that treats an empty disease field as "healthy" is wrong, and the Donor
panel's three-way split invites exactly that reading.

### 12.6 The committed first-paint snapshot is stale

`src/generated/atlas-snapshot.json` is from 2026-12-15 and still carries the old field set: it has
`tissue_type` and `sample_kind`, which are no longer panels, and lacks `tissue_general`, `sample_source`,
`assay_stated`, `suspension_type`, `perturbation_type`, `perturbation_agent` and `perturbation_role`. A build
refreshes it, but "a failed fetch keeps the committed file, so a build never fails here"
(`scripts/atlas-snapshot.ts:2`) — so one flaky fetch ships seven empty panels on first paint, silently. The
build should fail instead.

### 12.7 The provenance line is wrong on several panels

Three strings — "from GEO", "from reads", "from expression" — stand in for at least five methods. "from GEO"
is shown for Organ (computed here from the UBERON closure), Donor (computed from the disease term),
Development stage (rules plus a reviewed model pass) and all four perturbation panels (model-curated designs,
plus OLS lookups, plus a model pass). This is the gap section 3's classes close, and it is the one the owner
asked about directly.

### 12.8 Smaller things

- `/api/cells` threw three transient 5xx in 17 calls, all on broad cell-type or enum queries.
- `/api/cells/fields` reports 22,948 served samples; `/api/cells` totals 22,765. 183 served samples have no
  rows in the cell index.
- `samples.assay_stated` is literally the same array as `samples.assay` (`cells/cube.ts:151`), told apart only
  by which vocabulary the browser reads. One rename collapses two panels.
- Assay as stated shows both a literal GEO string "Unknown" (310,321 cells) and "not recorded" (268,544) as
  separate rows, with nothing saying they differ.
- "not recorded" is hidden on four panels (`levels.ts:25`) but shown on their siblings. For Perturbation that
  hides a 96.7M-cell gap while Perturbation type, Agent and Control kind all show theirs.
- Of the 18,272,096 cells whose material is a cell line or stem cell line, **45-56% carry no Cellosaurus id**.
- 2,664,520 cells (3.1% of tissue-known) have a UBERON tissue that none of the 66 organ terms covers.

### 12.9 The highest-coverage metadata in the catalog is not on the page

`design_factor`, `design_level`, `design_role` and `contrast_group` run at 90-92% coverage — higher than any
panel except Assay, Chemistry and Year — and have no panel at all. They are model-curated and marked as
candidates, which is a good reason to label them, not a reason to hide them. Section 3's `model-candidate`
class exists precisely so they can be shown honestly.

## 13. What the rest of the field does, and what seqout does

### 13.1 seqout exists and is a direct competitor

**seqout** (https://seqout.org, code https://github.com/saketlab/seqout, BSD-3, CRAN `seqout` 0.3.0 published
2026-12-04) is a metadata-harmonisation and search layer over GEO, SRA, ENA, ArrayExpress, DDBJ and
CNCB-NGDC, from Saket Choudhary's lab at IIT Bombay. Its citation is self-published — a BibTeX `@misc`
pointing at the website. No preprint, no DOI.

Live from its own API: 484,969 enriched projects, **16,643,883 enriched samples**, with per-field fill and
cardinality published per column — tissue 14.76M filled / 44,904 distinct; treatment 11.72M / 494,711;
disease 11.57M / 19,803; cell_type 4.94M / 39,087. Those cardinalities matter: at 44,904 distinct tissues
the harmonised fields are still largely *normalised free text*. The ontology ids are a separate, thinner
layer (`*_ontology_id`), not a collapse of the text.

What it exposes that this catalog does not:

- **Ontology-id filters with a descendant toggle** (`include_descendants`), over MONDO, UBERON, CL, EFO —
  the difference between "all liver disease" and "exactly MONDO:0005061".
- **The match tier as data.** `OntologyMatch()` returns which of exact / normalised / fuzzy / partial fired,
  plus a word-overlap score. Users are told to read the fuzzy and partial rows before trusting them.
- **Per-field coverage in the facet UI** — "cell_type: 4.9M of 16.6M" beside the facet, so a user sees what a
  filter will silently cost them.
- **Synonym expansion that can be switched off per ontology** (`exclude_ontology` across eight).
- **Read-derived facets**: microbial detection with evidence thresholds (`breadth_frac`, `kmer_mass`,
  `validated_only`), `has_matrix`, and expression-inferred sex with a dual-evidence verdict and confidence.
- **A natural-language parse you can inspect without running it** (`SeqoutSearchNL(dry_run = TRUE)` returns
  `q`, `filters`, `matched`, `excluded`, `warnings`).

Three of those — the match tier, per-field coverage beside the facet, and the inspectable parse — are
directly on the path this plan already proposes, and are cheap here.

### 13.2 Almost nobody publishes an accuracy number

| Project | Annotation method | Published benchmark |
|---|---|---|
| CELLxGENE Discover | submitter-supplied, rule-validated; **no annotation pipeline** | none |
| Human Cell Atlas | manual wrangling + ZOOMA lookup | none |
| Single Cell Portal | submitter-supplied, validated against OLS | none |
| Single Cell Expression Atlas | EBI curators, semi-automatic | none for curation |
| DISCO | manual (v2 reverted from automatic) | none; confidence tiers uncalibrated in print |
| scBaseCount (~502M cells) | LLM agent hierarchy | **none** — Methods describes an evaluation and reports no value |
| Pan-human Azimuth | MLP, calibrated | accuracy and F1 only in an unlabelled bar chart |
| seqout | rule-based | 8.8% of labels needed correction; neighbour agreement 4% / 33% / 94% |
| MetaSRA | algorithmic + logistic regression | accuracy 0.845 (n=367); real-value precision 0.989 / recall 0.672 |
| Gemma strain/cell line (Database 2026) | GPT-4o + RAG | **strain 77%, cell line 59%** over 9,390 experiments |
| Gemma agentic workflow | LLM tiers, ~25 calls/dataset | **F1 0.62 on factor values against a curator ceiling of ~0.55** |
| GEOMeta | GPT-5, 32 agents | 79-97% on a development set the authors say is not held out |

Four of the big atlases apply no automated annotation at all, so there is nothing to benchmark — their
automation is lookup, not prediction. But the two largest predictors, scBaseCount and Pan-human Azimuth, both
predict at scale and neither reports a usable number.

**The bar is low, and that is the opening.** A measured, reproducible agreement number published next to each
filter would make this the most transparent catalog in the field. Section 5's gold set is how; section 11's
sorted-population check is one free instalment.

### 13.3 Three things to copy exactly

1. **The neighbour-agreement benchmark.** seqout integrates, takes k nearest neighbours from *other* studies,
   and reports what share share the raw deposited label, the ontology term, and the rolled-up lineage: 4% →
   33% → **94%**. It needs no gold standard, runs on this catalog's own data, and measures the thing that
   actually matters — whether a harmonised label means the same thing across studies. It is also the most
   persuasive single argument for harmonisation found anywhere in this survey, and it doubles as the argument
   for filtering at lineage level rather than leaf level.
2. **Report against a curator ceiling.** The UBC Gemma team measured inter-curator agreement on their own
   corpus (~0.55 F1) and reported their model against it. That turns an awkward "62%" into "near the human
   ceiling", and it is the honest denominator for every number in section 5. Nobody else does this.
3. **Never ship a model's self-reported confidence.** The same team found the LLM's own confidence was
   *anti*-discriminative (AUC 0.38) while a separately trained error classifier reached 0.86. If a
   `model-candidate` class is introduced here, its score must come from a held-out error model, not from the
   model that made the call.

A fourth, from CELLxGENE: **pin ontology releases by date** (they name CL 2026-03-26, MONDO 2026-05-05,
UBERON 2026-04-01). Re-annotation diffs are only reviewable if the ontology version is fixed.

And a framing point, since two independent papers found LLMs surfacing real errors in human curation (the
Gemma study found 247 errors, ~2%, in its own gold standard): any model pass here should be presented as an
**auditor**, not a replacement for curation.

*Sourcing: the seqout findings are first-hand from its live API, CRAN record, source and vignettes. In the
comparison table, MetaSRA's 0.845 and Database 2026's 77%/59% were verified against the papers directly;
Elucidata's "93%" is abstract-only, GEOMeta's figures are the authors' own development set, and Pan-human
Azimuth's accuracy exists only as a figure. Treat those three as unverified.*

## 14. The ontology stack, verified

Ontology facts below were checked against live release files, OLS4, the CELLxGENE schema source and the
CELLxGENE and HCA production APIs on 2026-12-16.

### 14.1 The standard to align to is CELLxGENE Discover schema 7.1.0

Approved, CLI v7.1.2 published 2026-10-14. It is the first version with **perturbation fields** — the hardest
axis on this list acquired a published standard two months ago, and **9 of ~2,308 public datasets are
annotated with it**. Aligning now is nearly free; aligning in two years is not.

The fields it added: `experimental_condition_ontology_term_id`, `genetic_perturbation_id`,
`genetic_perturbation_strategy`, `perturbation_types`, and a guide-level `uns['genetic_perturbations']`
registry with protospacer sequences. Three gaps worth knowing: **no dose, no concentration, no timepoint**
anywhere in the spec, and `genetic_perturbation_strategy` is CRISPR-only — no RNAi, no overexpression, no
base editing. This catalog already stores dose and time in UO units, so on that point it is ahead of the
standard, not behind it.

### 14.2 Correction: Organ is not a level inside UBERON

Section 2 called Organ a roll-up of Tissue. That is true of **this repository's implementation** —
`tissueGeneral()` picks from 66 hand-checked terms that are ancestors of the tissue term — but it is not true
of UBERON, and the distinction matters for anyone extending it:

```
UBERON:0010000 multicellular anatomical structure
├─ UBERON:0000062 organ    — 3,419 descendants
└─ UBERON:0000479 tissue   — 2,029 descendants
```

They are **disjoint siblings**: only 89 terms descend from both, and together they cover 36% of UBERON.
**`UBERON:0000178` blood is in neither** — it is an organism substance, not an anatomical structure. So a
filter built on the UBERON `organ` subtree and a filter built on the `tissue` subtree would return
non-overlapping answers for reasons that are ontological accidents, and neither would find blood.

HCA split them and the result is live: its `organ` facet has 210 values, `organPart` 487, and **84 of the 210
(40%) appear in both**. HCA has since removed the `organ` label from its UI, and HCA Tier 1 has collapsed to
one anatomy field. CELLxGENE never split them: there is no `organ` field in the schema at all, only a single
`TISSUE_CALCULATED` filter with three panels (System 17 terms / Organ 28 / Tissue), where the Organ panel is
a curated list that **deliberately breaks the UBERON subtree** — blood, bone marrow and adipose tissue are in
it and are not organ descendants.

So: one anatomy axis, rooted at `UBERON:0001062`, traversing `is_a ∪ part_of` (a pure `part_of` walk reaches
530 terms and **none** of the 23 major organs), with the curated roll-up as pinned panels inside it. This
repo's 66-term list is already that; it just needs to be a level in one filter rather than a second filter.

### 14.3 Tissue's gap is normalization, not absence

Huang et al., *Genome Biology* 26:274 (2025), over 61,950 GEO studies and 2,168,620 samples: **99.9% of human
samples report tissue** — against age 19%, sex 13.8%, ancestry 4.2% — but "frequently labeled in
non-standardized ways."

This catalog has a tissue term for **55%** of cells. The missing 45% is not records that stay silent; it is
records this pipeline declines to read. That reframes section 6.1 from a nice-to-have into the largest single
recall gap on the site, and it sets the gold set's first job: measure how far below 99.9% the recall actually
is.

The best published mapping benchmark to measure against: Hawkins et al., *Nat Commun* 13:6736 (2022), gold
standard 11,618 samples / 153 terms, median auPRC under dataset-level cross-validation **0.74 for NLP-ML vs
0.48 for MetaSRA**, 0.93 combined, 0.97 adding expression. Their documented failure modes are this catalog's:
high-fat-diet text producing false adipose calls, and **"blood-related terms were the hardest to predict."**

### 14.4 Per-axis verdicts

| Axis | Verdict | The thing that bites |
|---|---|---|
| **Anatomy** | UBERON, one field, root `UBERON:0001062` | organ/tissue are disjoint siblings; blood is in neither (14.2) |
| **Cell type** | CL | **35.6% of live CL terms have more than one `is_a` parent** — a third of the ontology has no unique path from the root, so a strict tree UI must pick a display parent and say so |
| **Disease** | MONDO, `PATO:0000461` for normal | MONDO carries rare and common in one tree (16,370 of 31,828 classes tagged rare). EFO has stopped competing — it obsoleted its own disease root and now imports MONDO |
| **Life stage** | HsapDv + MmusDv | **the tree is in `part_of`, not `is_a`** — every one of the 239 live HsapDv terms is a flat `is_a` child of the root. The `part_of` graph is a clean mono-hierarchy, 8 levels, zero multi-parenting, fertilization to 114 years, one term per year |
| **Assay** | EFO, not OBI | OBI has **zero** 10x terms. Chemistry is already the leaf level of the EFO assay tree, which independently confirms the merge in section 2 |
| **Cell line** | Cellosaurus | **`cellosaurus.obo` contains 0 `is_a` axioms** — there is no hierarchy to show. Cell line can be a searchable leaf space with categories, never a tree |
| **Ancestry** | HANCESTRO + AfPO | a real 13-deep hierarchy and almost no data: ~1-3% of GEO single-cell studies report ancestry at all. This catalog's 88% is *called from reads*, which is why it is unusual — and why benchmarking it matters more here than anywhere else |
| **Cells vs nuclei** | no ontology; CELLxGENE's 3-value enum | the spec's **26-row** table determines the value from the assay for about half the assays *in the spec* — but in **this** catalog that buys almost nothing, because nearly every reads-proven assay here is 10x, which permits both. In practice the derivation yields Visium → `na` and little else, so the 23M ambiguous cells need the classifier, not the table |
| **Perturbation** | **no ontology exists** | see 14.5 |

### 14.5 Perturbation: nothing exists, so define it

An exhaustive registry sweep — OLS4 (296 ontologies), BioPortal (1,326), OBO Foundry (269) — returns **zero**
ontologies for experimental perturbation. The EFO and OBI branches that look promising are not: `EFO:0000727`
treatment has 8 thin children and **no compound-treatment subtree**; OBI's whole intervention-design branch is
about ten abstract terms, and the two most useful are childless leaves. (`OBI:0000011` is also now
*obsolete* — the live class is `COB:0000082`. Worth grepping for.)

So the three levels have to be defined here. The shape the field has converged on, from CELLxGENE 7.1.0,
PerturBase's 2 × 8 × 4 factorization, LINCS's 14 `pert_type` values and LaminDB's `pertdb`:

- **Level 1, status — four values, not three**: `perturbed`, `control`, `none`, `unknown`. The current panel
  has three and conflates the last two. `none` (an observational study) and `control` (the DMSO arm of a
  screen) are completely different user intents, and `unknown` is not optional for reprocessed GEO. Carry a
  `control_label_source` string recording the raw value matched (`DMSO_TF`, `non-targeting`, `NTC`) so the
  mapping is auditable without re-ingest — the community's control strings do not agree with each other.
- **Level 2, modality — about eleven values**, hand-maintained. Every serious project in this space has
  independently converged on a hand-maintained enum of roughly this size. Keep `crispri`/`crispra` separate
  from `crispr_ko`; keep `cytokine_ligand` out of `chemical`; `infection` has no home in any existing
  vocabulary and is common in public data. Make it multi-valued — a combination screen is genuinely both.
- **Level 3, agent — an external id, so nothing is maintained here**: ChEBI for compounds, HGNC (plus Ensembl)
  for genes, UniProt for proteins with CELLxGENE's `uniprot:` / `anti-uniprot:` prefixes, NCBITaxon for
  pathogens, EFO for diet and temperature.

One navigation insight worth taking: **ChEBI's structural hierarchy is unbrowsable (211,016 descendants under
molecular entity) but its role hierarchy is 1,649 terms.** "Kinase inhibitor" and "antineoplastic agent" are
what users click; compounds reach the role tree through `has_role`. CELLxGENE excludes the role branch from
what you may *store* — it says nothing about what you may *navigate*.

This maps onto what is already built: the 19-value `perturbation_type` is level 2 at finer grain, and the
agent field is already level 3. The work is reconciling the type list with the names above and splitting
level 1 into four.

### 14.6 This ships as about 1,500 nodes, not as ontologies

The ancestor closure of every tissue term in CELLxGENE's entire 322M-cell corpus is **1,193 UBERON terms,
7.9% of UBERON**; for cell type, 1,439 CL terms. CELLxGENE's whole corpus uses only 720 distinct UBERON
terms. Parse the large files at build time, ship the closure.

CZI already publishes exactly these, MIT-licensed and versioned with the schema, at
`raw.githubusercontent.com/chanzuckerberg/cellxgene-ontology-guide/main/ontology-assets/`: `organ_list.json`
(28), `system_list.json` (17), `cell_class_list.json` (23), `cell_subclass_list.json` (74),
`tissue_descendants.json` (30 KB), `cell_type_descendants.json` (68 KB), and per-ontology `.json.zst` graphs
(UBERON 1.01 MB, CL 191 KB, CVCL 726 KB). Two of the three roll-up levels this plan needs already exist as
files someone else maintains.

**One exception:** do not use CZI's assets for anything age-numeric. Their asset schema sets
`additionalProperties: false` and drops HsapDv's `start_ypb`/`end_ypb` bounds by design. Parse the raw OBO.
Note also that the HsapDv release the PURL serves (and CELLxGENE pins) is 23 months old and carries two
numeric bugs that `master` has fixed — `MmusDv:0000146` and `HsapDv:0000247` centenarian.

### 14.7 Licensing

Everything recommended is permissive: CC BY 4.0 (CL, MONDO, Cellosaurus, HANCESTRO, ChEBI, UniProt), CC BY 3.0
(UBERON, PATO, HsapDv, MmusDv), Apache 2.0 (EFO), and HGNC's blanket "no restrictions imposed."

**Three to resolve before shipping**, and one to avoid:

- ChEBI's `LICENSE` says CC BY 4.0 while its README prose says CC BY-**SA** 4.0. BY vs BY-SA is the difference
  between embedding freely and share-aliking a derived vocabulary. One email.
- EFO's and HsapDv's licenses exist only in a header or a registry entry, with no LICENSE file.
- Cellosaurus publishes **no archive** — mirror the release being pinned, or reproducibility is impossible.
- **Do not plan on DrugBank** (CC BY-NC, and downloads are currently paused), Cell Model Passports
  (CC BY-NC-ND) or DepMap after 24Q4 (**unverified** — an attempt to confirm this found only forum posts still
  saying CC BY 4.0, and the portal's licence panel is behind a human-verification gate; treat DepMap as not
  redistributable until someone reads that panel for the specific release). ChEMBL is
  the practical free substitute, at CC BY-**SA** 3.0.

And pin every ontology by release date, as CELLxGENE does — re-annotation diffs are only reviewable if the
version is fixed.

## 15. The per-filter documentation spec

Every axis gets one page section at `/docs/labels#<axis>`, reachable from that panel's `?`. The method prose
already exists and is good. What follows is the full template, and the rule is that **the five numbered
blocks are generated from data, not written by hand** — a hand-written accuracy number goes stale silently,
and a stale accuracy number is worse than none.

### 15.1 The template

```
<Axis name>

  <one sentence: what this field answers, and what one value means>

1 SOURCE
  Which GEO fields, or which pipeline step. Named, not described.
  The evidence string is stored per value and shown on hover.

2 METHOD                                            [generated]
  The provenance classes of §3, with the share of values in each:
    matched 71% · tabled 12% · model-reviewed 9% · stated 8%
  Each class links to what it means.

3 COVERAGE                                          [generated]
  cells · samples · studies carrying a value, each as a count and a share.
  And one sentence saying what absence means for THIS field:
    "not recorded" = the record does not state it in a form these rules accept
    "na"           = the question does not apply to this sample
    "unknown"      = the measurement ran and did not resolve
  These three are different and no axis may use one to mean another.

4 HOW WELL                                          [generated]
  Against the gold set (§5): precision, recall, n, and the date.
  Plus any free consistency check that exists for this axis (§15.3).
  Against a curator ceiling where one has been measured (§13.3).
  If there is no measurement yet, this block says exactly that,
  in those words, and links to the issue that will produce it.

5 KNOWN FAILURE MODES
  In the field's own words, from the code and from the error audit.
  Every entry names a concrete case, not a category.

ONTOLOGY
  Name, id prefix, pinned release date, licence, link to the term browser.
```

Block 4 saying "not yet measured" is not a failure of the page. It is the honest state for nine axes today
(§5), and writing it down is what makes the roadmap legible to a user instead of looking like an omission.

### 15.2 A worked example: Tissue

```
Tissue

  Where in the body the sample came from. One UBERON term; searching a
  term also finds every tissue that is part of it or a kind of it.

1 SOURCE
  The sample's own GEO record: a characteristic whose key names the
  tissue (tissue, organ, tissue type and similar), or the source name
  when it names exactly one known tissue. Never the sample title, the
  series text, or other samples of the study.

2 METHOD
  matched 71% · tabled 12% · model-reviewed 9% · stated 8%     [generated]

3 COVERAGE
  85,705,384 cells (55.1%) · 12,757 samples (55.6%)            [generated]
  "not recorded" means the record does not name a tissue in a form these
  rules accept. It does not mean the sample has no tissue: 99.9% of GEO
  human samples state one somewhere (Huang 2025), so this number is a
  measure of our reading, not of GEO's silence.

4 HOW WELL
  Not yet measured. The gold set that will measure it: <issue link>.
  For scale, the best published comparator on this task reaches auPRC
  0.74 under dataset-level cross-validation (Hawkins 2022).

5 KNOWN FAILURE MODES
  · "cortex" alone is ambiguous (brain, kidney, adrenal, thymus) and is
    left unmapped on purpose.
  · PBMC is not anatomy. It maps to tissue = blood, cell type = CL:2000001.
  · A bare "tumor" or "biopsy" carries no tissue and maps to nothing.
  · Blood-derived terms are the hardest class in every published
    benchmark of this task.
  · Organoid, iPSC-derived and cell-line material is Material, not Tissue.

ONTOLOGY
  UBERON · UBERON: · release 2026-11-05 · CC BY 3.0 · browse
```

Note what block 3 does there: it turns "45% missing" from an apology into a measurement with a known
denominator. That is the difference the owner is asking for across the board.

### 15.3 What can be measured without hand-labelling

Three axes have a second independent source already in the catalog, so they can carry a real number in block
4 before the gold set exists:

| Axis | The free check | Status |
|---|---|---|
| Cell type | called type vs the authors' sorted gate, where a sample states one | **measured**: 88.8% for T cell, 89.2% for leukocyte, 0% for pluripotent stem cell (§11) |
| Assay | detected chemistry vs the assay the GEO record states | available now: both fields are 100% covered, and the disagreement is the measurement |
| Cells or nuclei | intronic-share call vs the record's own "snRNA-seq"/"nuclei" words | available now, on the subset where the record says |
| Sex | called from reads vs the sex the record states | available now, and the standard easy case — it also bounds what to expect elsewhere |

Each is a *consistency* check, not accuracy: both sources can be wrong, and sorted gates are never pure. Say
so on the page. They still beat an unmeasured claim, they run on every release, and three of the four cost
one query.

The fourth measurement worth building, from seqout (§13.3): **cross-study neighbour agreement** — integrate,
take each cell's nearest neighbours in *other* studies, and report the share sharing the raw label, the
ontology term, and the rolled-up lineage. It needs no gold standard and it measures the only thing that
matters for a harmonised label: whether it means the same thing in two different studies.

### 15.4 Machine-readable

Blocks 2-4 are generated from one file per axis at `public/data/benchmarks/curation-<axis>.json`, on the
existing benchmark schema that already carries 22 pipeline capabilities with gating metrics and pass/fail.
The page reads those files; nothing is typed twice. `/benchmarking` gains a Curation section beside the
pipeline one, and `/croissant.json` gains the same numbers so a dataset consumer sees them without scraping.

One change to the existing framework: its `overall: "fail"` is a strict gate that reads as a verdict (§12).
The curation section should report "n of m gates passed" rather than a word.

## 16. Sequence

Ordered so that each phase is independently shippable and each one makes the next cheaper. Phases 0-2 are
presentation and correction over data that already exists. Phase 3 is the only one needing new human work,
and it is the one that makes everything above it defensible.

### Phase 0 — fix what is wrong (days)

Nothing else should ship on top of these, because they make every count on the page untrustworthy.

1. Exempt the none-row from the facet cut (§12.2). One line; it is currently hiding a 45% gap on tissue.
2. Fix `cellCov` to not sum a truncated facet (§12.1). Cell type coverage goes from 73.6% to 98.3%.
3. Fix `perturbationSummary` so `natural genetic variant` does not fall through to a stale legacy value
   (§12.3). ~3.9M cells currently show as control while carrying a perturbed row.
4. Split Sex's "ambiguous" into *ambiguous* and *not called* (§12.4), and keep PATO ids on the wire.
5. Make `scripts/atlas-snapshot.ts` fail the build instead of silently shipping a stale snapshot (§12.6).
6. Accept `perturbation=unknown`, and stop one sample matching both `treated` and `control` (§12.3).

### Phase 1 — show the ontologies that are already there (1-2 weeks)

7. Give `terms` a `parent` index on the cube wire, from the ancestors the server already holds (§10). This
   is the single change that unlocks everything below it.
8. Render the id beside every value and link it to a term browser. `Cube.id()` already exists and `Row`
   simply never receives it (§12, item 7).
9. Anatomy becomes one tree and absorbs Organ, with the existing 66-term roll-up as a pinned panel — not as
   a UBERON subtree, for the reason in §14.2.
10. Life stage becomes the HsapDv `part_of` tree and absorbs Age as a within-node refinement (§9, §14.4).
11. Disease and Sorted population render as trees. Cell type gains a stated display parent, since 35.6% of
    CL has more than one.

### Phase 2 — one question per panel (2-3 weeks)

12. Remove the Donor panel; document `PATO:0000461` on Disease (§2).
13. Merge Chemistry into Assay; move Assay as stated to the study page as a QC comparison (§2, §15.3).
14. Perturbation becomes one nested panel, status → modality → agent, with status split into four values and
    `control_label_source` recorded (§14.5). Agent labels switch to the matched term's label, with the
    authors' string as evidence (§7).
15. Material absorbs Cell line; its values align to CELLxGENE's `tissue_type` enum (§4).
16. Tumour role values made disjoint (§2).
17. Study design gains a panel, marked `model-candidate` (§12.9).
18. Provenance class per value in the API and a marker in the UI (§3). This is the column that makes the
    panel tag honest (§12.7).

### Phase 3 — measure (4-6 weeks, mostly waiting on people)

19. Ship the free consistency checks: sorted-gate agreement, assay stated-vs-detected, suspension
    text-vs-reads, sex stated-vs-called (§15.3). Four numbers, each one query, published per release.
20. Build the gold set: 1,000 samples, ≤2 per study, stratified by whether each field is filled, labelled
    from the GEO record alone by a person blind to the pipeline's output, frozen and versioned (§5).
21. Measure inter-curator agreement on a subset of it. This is the denominator everything else is reported
    against, and almost nobody publishes it (§13.3).
22. Generate blocks 2-4 of every docs section from `curation-<axis>.json` (§15.4).

### Phase 4 — fill the gaps, in the order the evidence supports

23. **Sample source rule review** (§6.1): 11.2M cells have anatomy but no material class. Read 50 records,
    find which guard fires, decide whether it should. Largest recoverable block, and it is a rule fix.
24. **Tissue recall** (§14.3): GEO states tissue for 99.9% of human samples; this catalog reads it for 55%.
    The gold set says how much of that 45% is readable. Expect this to be the biggest single win on the site.
25. **Cells-or-nuclei classifier** (§6.3): 23M cells in the ambiguous intronic band. Binary label, continuous
    feature already computed, known confound, thousands of confidently-called samples either side. Build it
    calibrated and abstaining — report a probability, do not just move the threshold.
26. **Disease recall** (§6.2): measure how many records state non-disease in a form the rules decline, and
    cross-check against CELLxGENE and HCA for studies in both.
27. **Ancestry**: first correct the method description, which `docs/DENSE-METADATA.md` no longer describes
    (§8). Then establish how many sites the current pipeline genotypes, which decides whether an admixture
    vector is possible at all.

### What is deliberately not in this sequence

**Cell-type depth.** The owner asked how far classification can go against the full extent of the ontology.
CL has 3,689 live terms and a maximum depth of 12, so the ontology is not the limit — the measurement is:
agreement with authors' labels runs 0.84 at compartment, 0.75 at lineage, 0.43 at cell type and 0.32 at
subtype, on 16 studies of a release that is no longer current. The honest next step is to remeasure that on
the current release before going deeper, not to add depth and hope. (The question said Cellosaurus; that is
the cell-*line* registry, which is a different axis and has no hierarchy at all — §14.4.)

**An age clock.** Held pending the feasibility review still in flight.

## 17. What needs the owner's decision

1. **Align to CELLxGENE 7.1.0 now?** Adoption is ~9 datasets out of 2,308, so the cost today is a rename and
   an enum. In two years it is a migration. This is the highest-leverage decision in the document.
2. **Four-value perturbation status.** `none` and `control` are different user intents and the current panel
   conflates them. Splitting changes what existing filters return.
3. **Does Donor come off the page?** It carries no information, but it is also the most legible phrasing of
   "healthy vs diseased" for a non-expert. The alternative is to keep the words as a shortcut *inside*
   Disease rather than as a panel.
4. **Show `model-candidate` values at all?** Study designs are 90-92% covered and currently invisible.
   Showing them marked is more useful and more honest than hiding them; it also means facet counts include
   values a model proposed.
5. **The gold set is a person's week.** Everything in §15 block 4 depends on it, and it cannot be delegated
   to a model without defeating its purpose. Who does it, and when.
6. **ChEBI's licence** (BY vs BY-SA) needs one email before any compound vocabulary ships (§14.7).
