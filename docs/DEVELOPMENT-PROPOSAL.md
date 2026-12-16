# Metadata, ontologies and contrasts: a development proposal

Companion to `docs/METADATA-AXES-PLAN.md`, which audits what `/search` exposes today and designs the target.
This document is the work register: every gap found, what closes it, and in what order.

Evidence is from the live catalog on 2026-12-16 (157,215,367 cells / 23,034 samples / 3,144 studies), from
ontology release files and the CELLxGENE schema source checked the same day, and from four research threads
whose load-bearing citations are named inline.

## 1. The three things that change the design

**CELLxGENE Discover schema 7.1.0 is the standard, and it is two months old.** Approved, CLI v7.1.2 published
2026-10-14. It is the first version with perturbation fields, and **9 of ~2,308 public datasets use them**.
Adopting it now is a rename and an enum; adopting it in two years is a migration of 23,000 samples. Every
field below is named to match it wherever it has a name. Where it does not — dose, concentration, timepoint,
duration, and any non-CRISPR genetic modality — this catalog already stores more than the standard does, and
those extensions are kept as additive columns rather than bent to fit.

**No perturbation ontology exists.** A sweep of OLS4 (296 ontologies), BioPortal (1,326) and OBO Foundry (269)
returns zero. `EFO:0000727` treatment has eight thin children and no compound-treatment subtree; OBI's
intervention-design branch is about ten abstract terms whose two useful members are childless leaves, and its
most-cited anchor `OBI:0000011` is now obsolete in favour of `COB:0000082`. This is the one axis that has to
be defined here rather than adopted, and §4 defines it.

**The curation is unmeasured.** The repo has a mature benchmark framework — 22 capabilities, gating metrics,
pass/fail, published at `/benchmarking` and in `croissant.json` — and **every capability measures the
pipeline, not the curation**. Tissue, disease, age, sample source, perturbation, cell line, tumour role,
sorted population and development stage are all published with no accuracy figure of any kind, and genetic
ancestry has no capability entry at all. That is also the opening: CELLxGENE, HCA, Single Cell Portal,
Expression Atlas, DISCO and scBaseCount publish no accuracy number either.

## 2. The gap register

54 items. The ID is used in commit messages and session briefs.

### Live defects — wrong numbers on the site

| | Gap | Evidence | State |
|---|---|---|---|
| G1 | `/api/cells/fields` summed a facet cut at 100 values, understating cell type by 38.5M cells (73.6% reported vs 98.3% actual) | `http.ts` `cellCov` over `query.ts:770` | **fixed** |
| G2 | Facets dropped the not-recorded row for any field with ≥40 values, so tissue read as complete when 44.9% is missing | `termFacet`, `SET_FIELDS`, `vocabFacet` | **fixed** |
| G3 | A sample whose only perturbed row is a natural genetic variant kept a stale legacy `sample_property` and read as a control (~3.9M cells) | `perturbationSummary` returns null, caller only overrode on truthy | **fixed** |
| G4 | Sex has no "not called" row: uncalled cells render as "ambiguous"; PATO ids are dropped from the cube wire | `fromCodes` vs `buildCube` | open |
| G5 | `scripts/atlas-snapshot.ts` ships a stale or empty snapshot when a fetch flakes, instead of failing the build — seven panels went blank | snapshot script | open |
| G6 | `perturbation=unknown` is not an accepted filter value, and the legacy `\|=` lets one sample match both `treated` and `control` | `sample-facts.ts:254`, `query.ts:502` | open |
| G7 | Tumour role values are not disjoint, and 76% of tumour samples carry donor status "not recorded" — an empty disease field is not evidence of health | cross-tab | open |
| G8 | Study design (`design_factor`, `design_level`, `design_role`, `contrast_group`) is 90-92% covered and has no panel | `SET_FIELDS` | open |
| G9 | `Cube.id()` is computed for every value and `Row` never receives it, so no ontology id is visible anywhere | `cube.ts:334`, `parts.tsx:160` | open |
| G10 | The cube wire ships `parent` only for cell type; `terms` is flat, so six ontology-backed axes cannot render as trees | `cube.ts:18,20` | open |
| G11 | `docs/DENSE-METADATA.md` describes an ancestry method (50 AIM SNPs, five continental populations, most human studies with no genotype layer) that no longer matches the 88%-coverage field being served | doc vs live | open |

### Redundancy — panels computed from other panels

| | Gap | Evidence |
|---|---|---|
| G12 | Donor status is a pure function of the disease term: healthy 7,590,957 = disease `normal` 7,590,957 | exact to the cell |
| G13 | Organ is a 66-term curated roll-up of Tissue and never adds a value Tissue lacks | `ontology-fields.ts:147` |
| G14 | Chemistry ≡ Assay: 8 values each, identical coverage, value-for-value identical counts, `10xv3` ⇔ `EFO:0009922` | identical facets |
| G15 | Development stage adds 314,013 cells (33 samples) beyond Age — 1.2% of its own coverage | 26,062,295 vs 25,807,913 |
| G16 | Cell line is a 6%-coverage top-level panel that only has a value when sample source is a line | coverage |
| G17 | `tissue_type` and `sample_kind` are projections of `sample_source` | `SOURCE_TO_*` maps |
| G18 | Four perturbation panels each project one column of one row model, so toggling one moves the others | `sample_perturbation` |

### Coverage and recall

| | Gap | Evidence |
|---|---|---|
| G19 | **Tissue is read for 55% of cells. GEO states it for 99.9% of human samples** (Huang et al., *Genome Biology* 26:274, 2025, n=2,168,620). The 45% is a normalization gap, not an absence gap — the largest single recall opportunity on the site | 85,705,384 cells |
| G20 | Sample source unknown for 43,089,961 cells, of which **11,211,205 (1,698 samples) already carry an anatomical term**. A guard is firing; this is a rule review, not a model | cross-tab |
| G21 | Of 27,146,099 control-role cells only 756,274 carry `normal`. But a control role is not evidence of a healthy donor: 9,741,145 are cell lines/organoids and 2,008,513 are controls in diseased donors. "Normal" is a recall problem; controls are not the fix | cross-tab |
| G22 | Cells-or-nuclei "not recorded" for 22,991,123 cells (3,191 samples) in the ambiguous intronic band; `na` = 627,857 = exactly the Visium count | facet |
| G23 | Ancestry not called for ~18M cells | facet |
| G24 | Age recorded for 25,807,913 of 157M cells (16.4%) — consistent with MetaSRA's 16.9% in 2017 and GEOMeta's 15.7% in 2026 | facet |

### Ontology and vocabulary

| | Gap | Evidence |
|---|---|---|
| G25 | **No perturbation ontology exists in any registry.** Levels 1 and 2 must be defined here | OLS4 / BioPortal / OBO sweep |
| G26 | CELLxGENE 7.1.0 not adopted: perturbation fields, `tissue_type` enum, suspension enum, `is_primary_data` | schema diff |
| G27 | **35.6% of live CL terms have more than one `is_a` parent** — a third of the ontology has no unique path from the root, so a tree UI must choose and declare a display parent | CL release |
| G28 | **`cellosaurus.obo` contains zero `is_a` axioms.** Cell line can never be a tree | release file |
| G29 | HsapDv/MmusDv are flat under `is_a`; the tree is in `part_of`. CZI's prepackaged assets strip the `start_ypb`/`end_ypb` bounds by schema design, and the released artifact is 23 months stale with two numeric bugs fixed on master (`MmusDv:0000146`, `HsapDv:0000247`). `adult stage` starts at 15 ypb, not 18 | raw OBO |
| G30 | UBERON `organ` and `tissue` are disjoint sibling subtrees covering 36% of UBERON between them, and `UBERON:0000178` blood is in neither. HCA split them and got 40% value overlap | release file |
| G31 | `OBI:0000011` is deprecated; the live class is `COB:0000082` | OLS4 |
| G32 | ChEBI's `LICENSE` says CC BY 4.0 and its README says CC BY-**SA** 4.0 — unresolved, and it decides whether a derived vocabulary must share-alike | release files |
| G33 | Ontology releases are not pinned, so re-annotation diffs are not reviewable | — |
| G34 | ChEBI's role hierarchy (`CHEBI:50906`, 1,649 terms) is the browsable tree users want ("kinase inhibitor"); the structural branch (211,016 descendants) is unbrowsable. Only the latter is used | release file |

### Benchmarks and provenance

| | Gap | Evidence |
|---|---|---|
| G35 | Zero curation benchmarks; all 22 capabilities are pipeline capabilities | `benchmarks/index.json` |
| G36 | `genetic-ancestry` has no capability entry; `chromosomal-sex` is incomplete; `cell-type` is failing; `overall: "fail"`, `n_pass: 0` | same |
| G37 | No gold set exists | — |
| G38 | Inter-curator agreement has never been measured — the denominator every other number is reported against | — |
| G39 | Provenance class is not exposed per value, so a panel tag cannot distinguish a GEO-stated value from a model-proposed one | API |
| G40 | Four consistency checks are available for the cost of one query each and none is implemented: sorted-gate agreement, assay stated-vs-detected, suspension text-vs-reads, sex stated-vs-called | §6 |
| G41 | Cross-study neighbour agreement — seqout's idea, needs no gold standard, measures whether a harmonised label means the same thing in two studies — not implemented | seqout |
| G42 | `overall: "fail"` is a strict gate that reads as a verdict on the resource | framework |

### Natural contrasts

| | Gap | Evidence |
|---|---|---|
| G43 | `suggestControl` picks *a* control; relevance is not ranked, so a DMSO vehicle arm and an unrelated healthy donor are not distinguished | `contrast.ts` |
| G44 | No discovery of shared groupings across studies — the case-control capability stops at the study boundary | — |
| G45 | Curated designs cover 90-92% of studies and are not surfaced anywhere a user can act on them | G8 |
| G46 | `control_label_source` is not recorded, so the mapping from the authors' control string (`DMSO_TF`, `non-targeting`, `NTC`) to a role is unauditable without re-ingest | schema |

### Pipeline hardening

| | Gap | Evidence |
|---|---|---|
| G47 | `/api/ingest/*` does not validate that submitted annotations conform to the vocabulary or that ontology ids are live | ingest routes |
| G48 | Provenance class is not recorded at write time, so it cannot be reported later | schema |
| G49 | Mapping rules drop silently: nothing records that a guard fired, so G20's 11.2M cells are invisible as a class | mapping rules |
| G50 | ~60% of human GEO samples state age only as a study-wide range; the pipeline has no censored-likelihood handling, so a binned age is either discarded or flattened to a point | Huang 2025 |

### Models and imputation

| | Gap | Evidence |
|---|---|---|
| G51 | Age imputation: feasibility now established (§7) — realistic at 7-9 y MAE on held-out studies, per cell type, interval-reported, in a separate opt-in field; irresponsible as a point estimate or merged into the recorded-age filter | §7 |
| G52 | Sex called-from-reads vs stated has never been compared, and **~1-2% of public transcriptomic samples carry a wrong sex label** (Toker et al., *F1000Research* 5:2103, 46% of 70 studies had ≥1; Lohr 2015; Javed 2020). **No systematic audit of sex misannotation in public scRNA-seq exists** — this catalog could produce that number cheaply and it doubles as per-study QC | literature |
| G53 | Cells-or-nuclei classifier for G22's ambiguous band: binary label, feature already computed, thousands of confidently-called samples either side | §6 |
| G54 | Per-donor variant calling: establish what the pipeline actually genotypes before any ancestry-admixture or variant-clock claim. Decides G23 and bounds §7 | to investigate |

## 3. Adopting the CZI schema, and what is still missing from it

### 3.1 What to take

Field names and value spaces follow CELLxGENE Discover 7.1.0 so that alignment is a rename, not a migration
(G26). The mapping, in full:

| This catalog | CELLxGENE 7.1.0 | Action |
|---|---|---|
| `cell_type_label` | `cell_type_ontology_term_id` | already CL; rename on the API, keep the alias |
| `tissue` | `tissue_ontology_term_id` | already UBERON |
| `sample_source` | `tissue_type` | adopt their enum as the value space (§3.3) |
| `suspension` | `suspension_type` | adopt the 3-value enum; derive from assay where the spec determines it |
| `disease` | `disease_ontology_term_id` | already MONDO + `PATO:0000461` |
| `development_stage` | `development_stage_ontology_term_id` | already HsapDv/MmusDv |
| `sex_genetic` | `sex_ontology_term_id` | already PATO — but ours is **called from reads**, theirs is self-reported. Keep both names distinct |
| `ancestry_genetic` | `self_reported_ethnicity_ontology_term_id` | **do not merge.** HANCESTRO is the shared vocabulary, but a genetic call and a self-report are different measurements and must not share a field |
| `assay` | `assay_ontology_term_id` | already EFO; absorb Chemistry as its leaf level |
| `organism` | `organism_ontology_term_id` | already NCBITaxon |
| `donor_id` | `donor_id` | already present |
| — | `is_primary_data` | **we report 100% as a stub.** Make it mean something or drop it |
| — | `experimental_condition_ontology_term_id` | adopt |
| — | `genetic_perturbation_id`, `genetic_perturbation_strategy`, `perturbation_types` | adopt as the external-id layer of §4 |
| — | `is_pre_analysis` | adopt |

And three **roll-up assets** CZI maintains that this catalog currently has no equivalent of, all MIT-licensed
and versioned with the schema at `cellxgene-ontology-guide/ontology-assets/`: `system_list.json` (17),
`organ_list.json` (28), `cell_class_list.json` (23), `cell_subclass_list.json` (74). Two of the three roll-up
levels §2 needs already exist as files someone else maintains. Take them; do not rebuild them.

### 3.2 Where this catalog is ahead, and should stay ahead

Alignment is not conformance. These have no CELLxGENE equivalent and are not given up to get one:

- **Dose and time in UO units.** 7.1.0 has no dose, concentration, timepoint or duration field anywhere.
- **Genetic sex and genetic ancestry called from reads**, at 88% ancestry coverage against the ~1-4% of GEO
  studies that state ancestry at all. This is the most unusual thing in the catalog.
- **Assay as stated vs assay as detected** — a disagreement, and therefore a free measurement (§6).
- **Curated study designs with contrasts** (`design_factor` / `design_level` / `design_contrast`), which is
  what §5 is built on and which no public catalog publishes.
- **QC tiers, mapping rate, median genes** as first-class public facts.
- **Non-CRISPR genetic modalities.** `genetic_perturbation_strategy` is CRISPR-only: no RNAi, no
  overexpression, no base editing. Our 19-value type list already covers them.

### 3.3 Spatial

`na` for cells-or-nuclei is exactly the Visium count (627,857 cells), which means spatial is already a
distinct material class in the data and is not modelled as one. CELLxGENE 5.x+ carries `array_col`,
`array_row`, `in_tissue` and a `spatial` block. Adopting those names costs nothing now and avoids a second
migration when spatial grows.

## 4. The perturbation vocabulary, defined

Nothing to adopt (G25), so this is the proposal. Three levels, each with a different maintenance cost.

### Level 1 — `perturbation_status`, four values

```
perturbed   the sample received the intervention under study
control     the sample is the comparator arm of a perturbation experiment
none        the study is observational: there is no intervention to be a control for
unknown     a perturbation study whose arm for this sample could not be determined
```

The current panel has three and conflates the last two. `none` and `control` are completely different user
intents — "give me untreated cells" and "give me the DMSO arm" are not the same request — and `unknown` is
not optional for reprocessed GEO. This split is the single change that makes the perturbation axis honest,
and it changes what existing filters return (§8, decision 2).

Alongside it, **`control_label_source`**: the raw string that matched (G46). The community's control strings
do not agree with each other, and without this the mapping is unauditable.

### Level 2 — `perturbation_modality`, multi-valued

Eleven values, hand-maintained, because every serious project in this space — CELLxGENE 7.1.0, PerturBase's
2 × 8 × 4 factorization, LINCS's 14 `pert_type` values, LaminDB's `pertdb` — has independently converged on a
hand-maintained enum of about this size.

```
chemical · crispr_ko · crispri · crispra · base_editing · rnai · overexpression
cytokine_ligand · infection · environmental · other
```

Three deliberate choices: `crispri`/`crispra` stay separate from `crispr_ko` because the biology differs;
`cytokine_ligand` stays out of `chemical` because users search it differently; `infection` has no home in any
existing vocabulary and is common in public data. Multi-valued, joined with `" || "`, because a combination
screen genuinely is both.

The existing 19-value `perturbation_type` is this level at finer grain. Reconciling the two is a mapping
table, not a re-annotation.

### Level 3 — `perturbation_agent`, an external id

Nothing maintained here. ChEBI for compounds, HGNC plus Ensembl for genes, UniProt for proteins (with
CELLxGENE's `uniprot:` / `anti-uniprot:` prefixes), NCBITaxon for pathogens, EFO for diet and temperature.

The presentation fix is separate from the vocabulary: 30 of the top 40 agents already carry an ontology id and
the page shows the raw evidence string instead (`"retinoic acid at day 12"`, `"durvalumab (anti-PD-L1"`,
`"APOE E3/E3"`). Show the matched term's label; keep the authors' string as the evidence on hover.

**Navigation**: browse by ChEBI's **role** hierarchy, 1,649 terms, where "kinase inhibitor" and
"antineoplastic agent" live (G34). Compounds reach it through `has_role`. CELLxGENE excludes the role branch
from what may be *stored*; it says nothing about what may be *navigated*.

### What this does not do

It does not make perturbation a tree in the UI. Level 2 is a flat enum by design, and level 3's id space is
211,016 ChEBI structural descendants. The tree is the role hierarchy, reached sideways.

## 5. Natural contrasts as a first-class capability

This is not a filter and should not be built as one. A filter answers "which cells match?"; a contrast answers
"which cells should these be compared against, and what else differs between them?" The second question has a
ranked answer, not a single one, and the ranking is the product.

### 5.1 A contrast is a pair plus a reason

`suggestControl` currently picks *a* control (G43). The capability needs to return *all* of them, each with a
tier and an explicit statement of what is not held fixed.

| Tier | The control | What differs from the case | Strength |
|---|---|---|---|
| 1 | The study's own declared reference arm (`design_contrast.reference`, grade A) | the intervention only | the authors' own comparison |
| 2 | Same-study vehicle or sham, modality-matched — DMSO for a chemical, non-targeting guide for a CRISPR screen | the intervention only | the example the owner named |
| 3 | Same-study untreated control, no matching agent | intervention, and vehicle exposure | strong |
| 4 | **Same donor, different arm or different study** | intervention, and study if cross-study | strong, and rare |
| 5 | Another arm of the same study, used as a comparator | two interventions, not one | situational |
| 6 | Cross-study match on the covariate key, no perturbation | **study**, plus whatever the key does not cover | weak, and must say so |
| 7 | Atlas background: everything matching species and tissue | everything | a sanity check, not a control |

Tiers 1-3 differ in the intervention and nothing else. Tier 6 differs in study, and the literature is
unambiguous about what that costs: a model can identify the submitting site at AUROC 0.964-0.998 (Howard et
al., *Nat Commun* 12:4423, 2021) or the hospital system for 99.95% of images (Zech et al., *PLoS Med*
15(11):e1002683, 2018), and when sites were confined to folds **51 of 56 predictable features degraded and 20
became undetectable**. A cross-study control is therefore categorically weaker than a within-study one, and
presenting the two alike is the mistake to avoid. The tier is the honest version of "not to the same level of
relevance."

### 5.2 The covariate key is both the ranking signal and the explanation

Every contrast carries a **match key** — the tuple held fixed — and reports component by component which parts
match and which differ:

```
species · tissue · cell type · assay · chemistry · suspension · material
· sex · age band · ancestry · disease (for non-disease contrasts) · study · donor
```

Rank by tier first, then by how much of the key matches, then by cells. Render the mismatching components,
always: a user who sees "matches on everything except chemistry and study" can judge the comparison
themselves, and a user who sees only "control: 1.2M cells" cannot. This is the "shared groupings" the capability
is for — a grouping *is* a set of key components held fixed.

### 5.3 Recurring natural experiments

Aggregate the other way and the catalog's distinctive asset appears: the contrasts that recur across studies.
"COVID-19 lung vs normal lung, 10x 3' v3, adult, cells" is a natural experiment present in *n* studies, and
*n* independent replications of a contrast is a far stronger object than any one study's arms. Publish them as
first-class, countable, linkable objects with their replication count. Nobody else does this, and this
catalog already holds the curated designs needed to build it (90-92% coverage, G45) and is currently showing
none of them (G8).

### 5.4 Genotype as the donor-identity key

The owner's recollection that the pipeline does per-donor variant calling over a panel is the open question
with the largest consequence here (G54), because a per-donor genotype is an **identity key**, and that unlocks
tier 4 — the only tier where the same donor appears on both sides.

Three things follow if the variants are there:

1. **Paired contrasts across studies.** The strongest comparison in the catalog, and currently unreachable
   because donor identity does not survive the study boundary.
2. **Duplicate-donor detection, which is a correctness problem now.** cellNexus found a single donor
   contributing 1.5M cells across three studies. Any headline count, any per-donor model and any contrast that
   treats studies as independent is wrong by however much that happens here, and nobody has measured it.
3. **It bounds the ancestry work.** Whether an admixture vector is possible at all (G23) depends on how many
   sites are genotyped — thousands, not the dozens `DENSE-METADATA.md` describes (G11).

This is an investigation of the processing pipeline, not of this repository, and it must come before any
ancestry-admixture or variant-clock claim.

### 5.5 What this is not

Not a filter in the rail. The entry points are the study page ("this study's contrasts"), a contrast browser
for the recurring experiments, and an API (`/api/contrasts`) that takes a case set and returns ranked controls.
Nothing about it belongs in the facet list.

## 6. Hardening the pipeline so this cannot recur

Every defect in §2 was found by reading, months later. These rules would have caught each one at write time,
and that is the test for whether a rule belongs on this list.

**1. Validate against the pinned vocabulary at ingest, and reject loudly** (G47). An ontology id that is not
live in the pinned release, an enum value outside the closed list, or an attribute name the vocabulary does
not know is an error, not a stored row. Today `/api/ingest/*` accepts them and the site shows them.

**2. Record the provenance class with the value, at write** (G48, G39). Seven classes: `stated`, `matched`,
`tabled`, `model-reviewed`, `model-candidate`, `measured`, `derived`. This cannot be reconstructed later —
it is either written down when the value is made or it is gone.

**3. A declined value is a datum.** This is the lesson of G20: 11.2M cells have an anatomical term, a rule
guard declined to assign a material class, and *nothing recorded that it happened*, so the class is
invisible except as missing coverage. Every mapping rule reports accepted / declined / no-match with a
reason, and the counts are stored. Without this, "we could not read it" and "we chose not to" are the same
number, and only one of them is fixable.

**4. Three kinds of absence, never conflated.** Conflating them is the most common defect in this audit:

```
not_recorded     the record does not state it in a form these rules accept
not_applicable   the question does not apply (cells-or-nuclei for a spatial sample)
unresolved       the measurement ran and could not decide (an ambiguous intronic band)
```

Sex's "ambiguous" (G4), cells-or-nuclei's "na" (G22) and tumour's "not recorded" (G7) are each one of these
wearing another's name. Store which.

**5. Pin every ontology release, and store the release on the row** (G33). Without it a re-annotation diff
is not reviewable: a changed value and a changed ontology look identical. Verify the pin by parsing the file,
not by trusting the PURL — the HsapDv PURL serves a 23-month-old release with two numeric bugs (G29).

**6. Ages carry their precision** (G50). ~60% of human GEO samples state age only as a study-wide range.
Store `age_min`, `age_max` and `age_kind` (`exact` · `binned` · `stage` · `study_range`), not a point. This
is what makes a later model trainable on the right likelihood, and what stops a decade bin from being read
as a birthday.

**7. Keep the raw evidence string beside the normalized value, always.** It is the audit trail for every
mapping, and G46 exists because control labels lost it.

**8. Conformance is a published number.** Each ingest writes accepted / declined / invalid counts per
attribute per rule version, and the dashboard shows it. A regression in curation then looks like a
regression, instead of looking like a quieter facet.

**9. Write only what changed, and size it first.** Unchanged from CLAUDE.md and worth restating here because
re-annotation is exactly the shape that gets it wrong: compare against D1, `UPDATE … WHERE col IS NOT ?`,
`npm run d1:estimate` before the load. A re-annotation pass over 23,000 samples with ~30 index rows per write
is the mistake that cost $370.

## 7. Models, and documenting them like methods

The rule for what becomes a model: **it must beat the rule it replaces on a held-out study split, and its
error must be published next to its output.** Two of the four below are not models at all.

### 7.1 The sex audit (G52) — first, because it is cheap and novel

Not a model. Compare the sex called from reads against the sex each record states, per donor, and publish the
disagreement rate. Public transcriptomic data carries ~1-2% wrong sex labels — 46% of 70 studies contained at
least one (Toker et al., *F1000Research* 5:2103), with independent estimates of 1.1% (Lohr 2015) and ~1%
(Javed et al., *Nat Commun* 11:3697) — and **no systematic audit of sex misannotation in public scRNA-seq
exists**. This catalog can produce it with one query. It is per-study QC, it is publishable, and it is the
positive control that every other model in this section needs: if the machinery cannot recover the easy case,
nothing built on the hard case is credible.

### 7.2 Cells or nuclei (G53) — first real model

The ambiguous intronic band holds 23M cells. Binary target, the discriminating feature already computed, and
thousands of confidently-called samples on either side to learn from — including some where the record states
the answer outright. Build it calibrated and **abstaining**: the output is a probability and a refusal band,
not a moved threshold. Report the abstention rate beside the accuracy, because a classifier that answers
everything is measuring the wrong thing.

### 7.3 Age (G51) — feasible, and only in this form

The literature is now in hand and it converges. Peters et al. 2015 (*Nat Commun* 6:8570, n=14,983 bulk whole
blood) reached **MAE 7.8 years**; IDEAL-Age 2026 (*Genome Biology* 27:1, ~20M cells, 35 methods) reached
**7.81 years external** against 3.91 in training. A 15,000-sample bulk study and a 20M-cell single-cell
benchmark landing on the same number from eleven years apart says ~7-9 years is the floor for RNA, not a
tuning problem. Non-negotiable conditions:

- **Hold out whole studies.** Fleischer et al. 2018 went from a median 4.0 years in leave-one-out to 14.5 on
  an independent cohort, R² 0.81 to 0.20. Howard et al. 2021 dropped age in TCGA from AUROC 0.605 to
  **0.479, below chance**, once sites were confined to folds. Any number from a cell-level or sample-level
  split is an artefact. Group donors across studies too.
- **Per cell type.** The shared core of genes that clocks select across cell types is ~1 gene, against ~70
  for detection (Buckley et al., *Nature Aging* 2023).
- **Predict at the donor**, from bootstrapped pools of ~15 cells rather than raw cells or naive pseudobulk.
  Type-1 error rises *with* cell count under per-cell modelling — 0.561 at 50 cells per donor, 0.888 at 500
  (Zimmerman et al., *Nat Commun* 12:738).
- **Report an interval, not a year.** Conformalized quantile regression reached 89.7% empirical coverage at a
  nominal 90% on 728 samples across 11 GEO datasets (Li et al., *Genetic Epidemiology* 2025). Report
  *measured* coverage, because study batch effects make exchangeability false.
- **Never in the same field as a recorded age.** A separate, opt-in `age_predicted`, defaulting off, with the
  interval and a per-cell-type accuracy, and a refusal for sorted samples, unrepresented tissues and low cell
  counts. The confidently-imputable subset is systematically unrepresentative (Lung et al., *PLoS Comput
  Biol* 16(11):e1007450), and a filter thresholds away the uncertainty that is the only honest part of the
  output.

Validation sets that are genuinely external — not reachable from a GEO-derived corpus — are SEA-AD from AWS
(84 donors, 65-102, exact ages; take the AWS copy, not CELLxGENE's, which collapses ≥90 into one category)
and ROSMAP via Green et al. 2024's supplementary ages (465 donors, 65.9-108.3, uncensored). HLCA is **not**
external: 58.9% of its cells come from GEO.

### 7.4 What goes on the page

Each model's section carries: the question; the data and its exclusions; **the split, stated in the first
paragraph**; the result with n, the interval and the date; a per-stratum breakdown by tissue, sex and
ancestry rather than one pooled number; the negative results; and what would falsify it. A number that came
from a within-study split is labelled as one or not published.

And a model's self-reported confidence is never the published accuracy — it scored AUC 0.38 against 0.86 for
a classifier trained on errors. The gold set is the number; confidence is an input to it.
