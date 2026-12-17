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

57 items. The ID is used in commit messages and session briefs. G11 is retracted below after reading the
pipeline source; G1-G3 are fixed in this branch.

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
| G11 | ~~`DENSE-METADATA.md` is stale on ancestry~~ — **retracted.** `singlet/include/singlet/pileup/ancestry.h` confirms the doc exactly: 50 AIMs, five continental populations, maximum likelihood, `ambiguous` below 5 informative markers. The doc is accurate; the consequence is §5.4 | code read | **not a defect** |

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
| G54 | Per-donor variant calling **exists and is richer than assumed** — the question is a policy one, not an investigation. See §5.4 | code read |
| G55 | `is_primary_data` is reported as 100% covered and is a stub. Without it, a meta-analysis that reuses cells inflates every count on the site — which is why CELLxGENE made it a required boolean | `http.ts:369` |
| G56 | **No `sampled_site_condition`** (HCA's `healthy` / `diseased` / **`adjacent`**). Neither this catalog nor CELLxGENE has it, and tumour-adjacent normal is the worst silent error on the disease axis — it is the mechanism behind G7 | HCA |
| G57 | The gene-annotation reference version is not published per matrix. 7.1.0 pins GENCODE v48/vM37; for a reprocessing catalog this is the single most important reproducibility fact about the matrices | schema |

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

## 5. Natural contrasts

### 5.1 Correction: most of this is already built

`functions/_shared/cells/contrast.ts` is 343 lines and does considerably more than the audit credited. Read in
full, it already provides:

- **A priority order for choosing the control**, which is close to the tiering proposed below:
  curated contrast side → curated design-level reference → disease to `PATO:0000461` → perturbation to control
  roles → tumour to adjacent normal. It even distinguishes **genetic from treatment controls**, picking
  non-targeting-guide and wild-type for a CRISPR case and vehicle/untreated/mock for a chemical one. That is
  precisely the DMSO-sham-versus-CRISPR-knockout distinction the owner described, already implemented.
- **`differences()`** — per-field total-variation distance between the two groups over ten checked fields, with
  a suggested `common` value that evens a confounded field out. This is a *quantitative* version of the
  covariate key, better than the match-key sketch it replaces.
- **`FAMILIES`** — an explicit encoding of which fields describe the same thing at different grain. It lists
  exactly the redundancies G12-G18 found independently, which means the overlap was already known here; it was
  only the facet rail that never acted on it.
- **`within_study` / `between_study` / `design: within|between|mixed`**, and a note emitted verbatim when no
  study holds both groups: *a between-study contrast confounds the groups with the studies; correct for study.*
  The confounding caveat is already in the product.
- **`matched_control`** — restricts the control group to the tissue, sample source and assay that most of the
  case group has.
- **`curatedOffers()`** — surfaces the study's own curated contrasts, ranked by the smaller side's cell count.

So G43 and G45 as originally written were wrong. The capability exists, it is good, and it is reachable at
`/api/cells/contrast`, through the MCP tool `build_contrast`, and in `ContrastDesign.tsx`.

### 5.2 What is actually missing

Four things, and they are narrower and more tractable than a rebuild.

1. **One control, not a ranked set.** `suggestControl` returns the first match in its priority order and stops.
   The owner's point is that the other controls exist and are worth offering at lower relevance. Return the
   whole ranked list — each with the tier it came from and its `why` string — rather than the winner alone.
   The ordering logic is already written; it needs to yield instead of return.
2. **No tier label on the wire.** `why` is prose. A machine-readable tier (1-7) and an explicit `confounds`
   list are what let a client sort, filter and caveat. A user comparing across studies should see the
   confounding as a field, not as a sentence in `notes`.
3. **No donor-level pairing.** `donor_id` exists as a facet and nothing uses it to find the same donor on both
   sides of a contrast. This is the strongest comparison available and it is currently unreachable (§5.4).
4. **No cross-study aggregation of recurring contrasts.** `curatedOffers` works within the studies at hand.
   Nothing asks the complementary question: which contrasts recur *across* studies, and how many times? A
   contrast replicated in nine independent studies is a far stronger object than any single study's arms, this
   catalog holds the curated designs to find them (90-92% coverage), and no other resource publishes them.
   This is the most distinctive thing on the whole proposal.

`control_label_source` (G46) stays as written: the raw control string is not retained, so the mapping from
`DMSO_TF` or `NTC` to a role cannot be audited without re-ingest.

### 5.3 Tiering, as an addition to what exists

| Tier | Control | Source in today's code | Confounds |
|---|---|---|---|
| 1 | The study's declared reference arm | `contrast_group` `:reference` | none beyond the intervention |
| 2 | Curated design-level reference for the same factor | `design_level` + `design_role` | none beyond the intervention |
| 3 | Modality-matched vehicle or non-targeting guide | `CONTROL_ROLES_GENETIC` / `_TREATMENT` | vehicle exposure |
| 4 | **Same donor, other arm** | — **missing** | study, if cross-study |
| 5 | Healthy donors, everything else equal | disease → `donor_status: healthy` | donor pool |
| 6 | Adjacent normal | `tumor_sample_type` | field is unreliable: see G7, G56 |
| 7 | Cross-study covariate match | `matched_control` | **study** — the dominant confounder |

Tier 7's cost is not a matter of opinion. A model identifies the submitting site at AUROC 0.964-0.998 (Howard
et al., *Nat Commun* 12:4423, 2021); confining sites to folds made **20 of 56 predictable features
undetectable**, age among them, falling from 0.605 to **0.479, below chance**. Zech et al. (*PLoS Med*
15(11):e1002683, 2018) found that sorting by hospital system alone reached AUC 0.861 on a clinical label. The
engine already says this in prose; the tier makes it actionable.

### 5.4 Correction: the genotypes exist, and the question is policy

G54 asked whether per-donor variant calling happens. It does, and at a scale well beyond what was assumed.
From `singlet/docs/pipeline-outputs.md` and the pileup headers:

- **The SNP panel is 1000 Genomes phase 3 at AF ≥ 5%, genome-wide** (`genome1K.phase3.SNP_AF5e2.chr1toX.hg38`),
  not a small panel. Per-cell alt and total depth are written as `private/snp_ad.*` and `private/snp_dp.*`.
- **Per-donor genotypes from demultiplexing**: `private/donor/donorN.vcf`, plus `donorN_callable.rle.gz` — a
  run-length map of exactly where that donor's summed depth supports a confident genotype.
- **Mitochondrial haplotypes per donor**: `donorN_mt_variants.vcf`, `donorN_mt_consensus.fa`, heteroplasmy.
- **Allele-specific expression**, **RNA editing** over REDIportal (15.6M human sites), and **HLA genotypes**
  from T1K per sample and per donor — the last validated at 268/268 two-field accuracy on Geuvadis.

And the governing rule, from `singlet/CLAUDE.md` line 16: *"Genotypes are never stored in public objects or
served; inferred ancestry and chromosomal sex labels may be."* Everything above is under `private/`, mirrored by
`_restricted.py` and `run_provenance.h::is_private_output`. (The output table is at
`docs/pipeline-outputs.md` on that repository's default branch; it is not checked out in the main working tree.)

That reframes three things:

- **Ancestry (G23) is not a rerun.** The 88%-covered public field comes from the 50-AIM maximum-likelihood
  classifier in `ancestry.h`, which returns one of five continental populations or `ambiguous`. Fifty markers
  support a continental *assignment*; they do not support **admixture proportions**, and an NMF over 50 AIMs
  would produce components that look like proportions and are not identifiable. The genome-wide panel *could*
  support admixture — the depth is already written per cell — so this is a question of what may cross the
  public boundary, not of whether the data is there.
- **Donor identity across studies is reachable** (tier 4, §5.2). `donorN_callable.rle.gz` plus the panel depths
  are exactly an identity key. Two consequences: paired contrasts become possible, and **duplicate donors
  become measurable** — cellNexus found one donor contributing 1.5M cells across three studies, and any
  headline count or per-donor model here is wrong by however often that happens in this catalog. Nobody has
  measured it.
- **A cell-line authentication study is already written and unrun.** `singlet-agents/bench/atlas-finding/`
  holds the full design — thresholds fixed before seeing data, controls on K562/HEK293/Jurkat/HeLa and on
  Cellosaurus "problematic" lines, Wilson and study-clustered bootstrap intervals — with `04_genotype.py` a
  stub blocked on two unresolved inputs: where the private sidecars actually live, and which public germline
  reference to fingerprint against. Resolving those two is a day of work and yields the first measured accuracy
  number for any curated field in the catalog.

### 5.6 What crosses the boundary: the verdicts

An independent governance review of the three candidate summaries returned three refusals and one
recommendation. Its reasoning is adopted here, and it overrides the earlier draft of this section.

**Donor-identity hash — do not publish, in any form.** The attack is not inversion, it is **recomputation**.
Anyone holding an independent genotype of a target — a consumer-genomics file, a clinical exome, a discarded
cup sent to a testing service — reproduces the catalog's own documented hash procedure and looks the digest up
in the public index. That is a searchable biometric, and it answers the question that actually causes harm:
*membership*. "This person's cells are in GSE-X, a lupus cohort", returned to anyone with a browser and no
sequencing. There is no constrained form that keeps the linkage utility and removes the lookup capability,
because **they are the same capability**: a salt the catalog can still compute is a lookup oracle if it is ever
disclosed or the service is queryable, and truncation trades precision for a collision rate that makes the
result simultaneously re-identifying and scientifically unreliable.

**Per-sample `same_donor_as` edge — do not publish.** It supports no external lookup, which makes it the least
disclosive of the three, but it publishes the *partition* of samples into donors. That lets anyone merge one
donor's phenotypes across studies — a donor appearing in both a healthy-control study and a disease cohort is a
disease disclosure about an individual who is unnamed and now richly characterised — and in a small study with
distinctive metadata the merged profile approaches identifiability on metadata alone.

**Duplicate-donor rate as a published statistic — build this, and it is sufficient.** The decisive observation:
**the scientific need is a rate, not a mapping.** Compute the linkage entirely inside `private/` and publish only
aggregates — a catalog-level percentage with a confidence interval and a stated method, a distribution of donors
by number of studies contributed to, and a per-study count of affected samples that never names the partner and
is suppressed below five. That fixes the headline counts, bounds the independence violation, and lets any
per-donor model carry a correction factor or a study-clustered variance inflation. Validate it with the
threshold-fixed design already written in `singlet-agents/bench/atlas-finding/`.

The honest framing of what is lost: **paired-donor contrasts are a feature request; the duplicate rate is a
correctness requirement.** Only the second needs anything to move. Tier 4 of §5.3 stays unreachable, and the
route to it is controlled access with a signed use agreement, not a public field.

**Admixture vector — not yet.** Low individual risk; arguably *less* misleading than the present five-way
assignment, since `EUR` at 0.6 confidence is a false crispness. But it is the wrong frame: the real issue is
group-level. Continental proportions make quantitative and plottable exactly the misuse the ancestry-inference
literature documents — genetic ancestry read as race or as self-identified population, and "population X has
more of disease Y" claims assembled across 3,144 heterogeneous studies with no cohort context. It also does not
map onto HANCESTRO, which is a vocabulary of populations rather than a continuous simplex, so it would need a
parallel field — itself a signal that it is a different kind of claim. Against that, suppressing ancestry
information is also a harm; it is how the field acquired atlases that are 80% European with no way to notice.
Verdict: eligible after a governance statement and the HANCESTRO question are settled, shipped *alongside* the
assignment rather than replacing it, with posterior intervals rather than a point simplex, a marker-coverage
floor, and **not** exposed as a facet or a stratification variable in the comparison panel, which is where the
misuse happens. And never by NMF over the 50 AIMs — §5.4 is right that those components are not identifiable,
which is a correctness error independent of any privacy question.

### 5.7 The larger finding: the private store itself

This outranks every publishing question above, and it is live today.

The pipeline generates and retains, for ~3,144 open-access public GEO deposits, genome-wide per-cell allele
depths over the 1000G panel, per-donor VCFs, per-donor callable maps, mitochondrial haplotypes and HLA types,
covering an unknown number of individuals whose original consents are unavailable and mostly predate any
contemplation of cross-study genotypic linkage. That store is a re-identification database held by a single
lab. This review found no documented access control, encryption-at-rest policy, retention limit or breach plan
for it.

The question "may a hash be published?" is downstream of "**who may read `private/`, for how long, under what
controls?**" That one should be answered first, and it is not an engineering decision.

### 5.8 Questions for the institution

Phrased so they can be answered, and in priority order. The first is about what already exists, not about
anything proposed.

1. We hold, in restricted storage, genome-wide germline genotypes and HLA types derived from ~3,144
   open-access public GEO single-cell deposits, covering an unknown number of individuals whose original
   consents are unavailable. Is retaining this derived store human-subjects research requiring review, and what
   access controls, retention limit and breach obligations attach to it?
2. Does publishing a one-way donor-identity hash computed from those genotypes — which lets anyone holding an
   independent genotype of an individual determine whether that individual's cells appear in our catalog and in
   which studies — constitute disclosure of identifiable private information, given that the underlying reads
   are already openly available in SRA?
3. Does publishing a sample-to-sample `same_donor_as` graph, with no allele, constitute identifiable
   disclosure, and does the answer differ within versus across studies?
4. We already publish a five-population continental ancestry assignment. Does refining it to continental
   proportions change our obligations, and what labelling does the office require?
5. These are secondary analyses of open deposits with unavailable consents. What is the office's position on
   our scope of permitted derivation, and what opt-out obligation do we have to original submitters or their
   IRBs?

On the "it is already public" argument, both sides honestly: the marginal information is near zero, and
refusing to publish a convenience summary protects no one against a determined adversary while taxing
legitimate researchers. But risk is a function of cost, skill and discoverability rather than of information
content, and converting a weeks-long conspicuous bioinformatics project into one public index lookup changes
the adversary population from "has a cluster and knows what `cellsnp-lite` is" to "has a browser." That is the
basis on which controlled access for summary statistics was established after Homer 2008, where every input was
also already public. The cross-study linkage does not exist anywhere today, and "someone else could have built
it" is not a defence an institution accepts for a tool published under its own name whose primary novel
capability is re-identification.

### 5.5 What this is not

Not a filter in the rail. The entry points stay the study page, the comparison panel, and
`/api/cells/contrast`, plus one new browser for the recurring cross-study experiments of §5.2 item 4.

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

## 8. Workstreams

Five streams, scoped so that no two own the same file. Field *definitions* belong to S1 alone; S2 is additive
to the wire and the rail and removes no panel, because a panel should not come off the page before the axis
that absorbs it is documented.

### S1 — Vocabulary and CELLxGENE alignment
`functions/_shared/ontology-fields.ts`, `cells/fields.ts`, `cells/sample-facts.ts`, `schema/`

The three-level perturbation model of §4, crosswalked to 7.1.0's own enums (whose L2 is only five
Discover-computed values — `chemical`, `diet`, `genetic`, `protein`, `temperature` — so ours is the finer
grain and maps onto theirs for export). Four-value status, `control_label_source`, the `tissue_type` enum, the
suspension derivation from the spec's 26-row assay table, `sampled_site_condition`, and a decision on
`is_primary_data`. Closes G4, G6, G7, G25, G26, G46, G55, G56.

### S2 — Trees and the facet rail
`src/lib/cube.ts`, `functions/_shared/cells/atlas-cube.ts`, `src/components/find/parts.tsx`, `src/lib/levels.ts`

The `parent` index on `terms`, which is the one change that unlocks six axes; the ontology id rendered and
linked; Disease, Sorted population and Anatomy as trees with a declared display parent for multi-parented CL.
Additive only. Closes G9, G10, G27.

### S3 — Contrasts
`functions/_shared/cells/contrast.ts`, `functions/api/cells/contrast.ts`, a new browser page

The ranked control list with machine-readable tiers and a `confounds` field, and the cross-study
recurring-contrast aggregation of §5.2 item 4. Builds on what §5.1 establishes already works. Closes G43, G44.

### S4 — Documentation and curation benchmarks
`src/pages/DocsLabels.tsx`, `public/data/benchmarks/`, `scripts/`

The five-block template generated from `curation-<axis>.json`, and the four consistency checks that need no
hand-labelling — sorted-gate agreement (already measured at 88.8% / 89.2% / 0%), assay stated-vs-detected,
suspension text-vs-reads, and the sex audit of §7.1. Closes G35, G36, G39, G40, G42, and starts G52.

### S5 — Genotype summaries and cell-line authentication
`Singlet-Bio/singlet-agents`, `bench/atlas-finding/`

Resolve the two inputs blocking `04_genotype.py`, run the study, and publish the first measured accuracy for
any curated field. Then scope which derived summaries may cross the `private/` boundary — a donor-identity
hash, an admixture vector, a `same_donor_as` edge — without moving a genotype. Closes G54, informs G23 and
tier 4 of §5.3.

### Not started here

**Tissue recall (G19)** is the largest single win on the site and it is a rules-and-gold-set problem, so it
waits on S4's gold set rather than guessing. **The age clock (G51)** waits on S5, because its only honest
form needs per-cell-type donor aggregation and the duplicate-donor rate. **Sample source (G20)** is 50
records of reading and belongs to whoever owns the mapping rules after S1.

## 9. Decisions for the owner

1. **Align to CELLxGENE 7.1.0 now?** Nine datasets out of ~2,308 use the perturbation fields. Today it is a
   rename; in two years it is a migration of 23,000 samples. Highest leverage item in the document.
2. **Four-value perturbation status.** Splitting `none` from `control` changes what existing filters return.
3. **Does Donor come off the page?** It carries no information (G12) but it is the most legible phrasing of
   "healthy vs diseased" for a non-expert. The alternative is to keep the words inside Disease.
4. **Show `model-candidate` values?** Study designs are 90-92% covered and invisible. Showing them marked is
   more useful and more honest than hiding them, but it puts model-proposed values into facet counts.
5. **The gold set is a person's week**, and it cannot be delegated to a model without defeating its purpose.
6. **The `private/` store's governance** (§5.7) — not the publishing question, which §5.6 now answers. The
   hash and the per-sample edge are refused on review; the duplicate-donor *rate* is approved and is being
   built; admixture waits. What remains is prior to all of it and is live: who may read that store, for how
   long, under what controls. §5.8 has the five questions for the institution, and the first concerns data
   already held rather than anything proposed.
7. **ChEBI's licence** (BY vs BY-SA) needs one email before any compound vocabulary ships.

## 10. Decisions taken during the campaign

Three design reviews ran before implementation. Where a review contradicted the proposal, the review won and
the sections above were corrected. Recorded here so the reasoning survives.

### 10.1 Perturbation vocabulary

- **`none` must be earned, never inferred from absent rows.** The single most consequential correction in the
  campaign. ~97.2M cells have no `sample_perturbation` row, and that means either "observational study" or
  "the annotator found nothing". Labelling them all `none` would convert every recall miss into a false claim
  that cells are untreated, silently contaminating other people's control sets — and `none` would be the
  largest value in the field, the one users reach for as a clean baseline. So `none` is assigned only where a
  study is positively determined to be observational; everything else is `unknown`.
- **The existing `perturbation` field keeps its value space.** `perturbation_status` is added beside it and
  `perturbation` becomes a deprecated computed alias. Changing it in place would break saved URLs, the Python
  and R clients, the MCP field description, the `"control"` and `"genetic"` string matches in `contrast.ts`,
  the cube vocab, and the wire bitmask that is indexed by position in `PERTURBATIONS`.
- **The eleven-value L2 list was wrong.** It left germline knockout/knock-in, antibody, cell therapy, vaccine,
  injury-or-surgery and co-culture with no home, which would have inflated `other` — already the largest
  bucket at 19.5M cells. `environmental` is dropped as too vague in favour of `diet` and `physical`, and
  `antibody`, `germline_model` and `vaccine` are added. All 19 stored types are kept; L2 is a *grouping* over
  them rather than a replacement, so the fine grain survives.
- **`natural genetic variant` leaves the perturbation axis.** It is a genotype, not an intervention, and it
  was the root cause of the ~3.9M-cell defect fixed in this branch.
- **Almost none of this needs a D1 write.** Status, modality, the alias and the CELLxGENE export strings are
  all computable where the rows are already loaded. Only the study-level observational determination (~3,144
  rows) and possibly `control_label_source` need writing.
- Status is the *sample's arm*, not the cell's — pooled Perturb-seq samples hold perturbed and non-targeting
  cells in one GSM, while CELLxGENE's equivalent fields are per cell. This is documented rather than solved.

### 10.2 Search usability

- **The rail is already folded**, one line per panel. So 23 panels to 14 saves nine one-line rows, and the
  real gain is removing filters that silently narrow each other — not decluttering. The merge rationale in
  §2 stands, but its stated benefit was overclaimed.
- **Synonym- and id-aware type-ahead is worth more than every tree in the plan combined**, and it displaced
  the `parent` index as the keystone change. Find is currently a substring match on the label alone, so
  "Treg" finds nothing. One search box with synonyms, ids, cell counts and a one-line ancestor path fixes
  multi-parent terms, the names lost to panel merges, and unfamiliar ontologies at once.
- **Trees only for cell type and anatomy, and shallow** — the curated roll-up, then terms that have data,
  skipping intermediate nodes holding no cells. Trees for disease, life stage, assay and sorted population
  are named as the likeliest waste in the plan: a MONDO tree's upper levels are not how anyone looks up IPF,
  assay has eight values, and HsapDv per-year nodes would hide an age slider that already works.
- **Do not merge Cell line under Material.** "Is there K562 data" is a top-level question and three clicks
  down is where it goes to die. §4's Material row is amended accordingly.
- **Ontology ids belong in hover and copy, not beside every row** — in a narrow rail an id displaces the
  label and the count.
- **Provenance marks: per panel, not per value.** Seven classes is curator vocabulary; a user needs three
  (authors said it, measured from the data, inferred by a model). A "model-proposed" badge scattered across
  rows reads as contamination; a whole panel labelled that way reads as honest. And a sharp observation that
  the plan had not reckoned with: **cell type, the flagship axis, is itself model-called**, so calling it
  "measured" while flagging study design as "model" will not survive a sceptical reader.
- **Rescale the value bars against recorded cells.** A direct consequence of the not-recorded fix in this
  branch: otherwise every bar in Age (16% coverage) and Cell line (6%) collapses to a sliver.
- **The checkbox model is the real hazard.** Every box starts checked, so a user who unchecks all and picks
  "liver" silently drops 45% of the catalog. Say so once near the total.

### 10.3 Governance

See §5.6 for the verdicts, §5.7 for the finding that outranks them, and §5.8 for the questions.

## 11. S5 findings: the genotype store, and what they change

### 11.1 The store is located, and it is already closed by an owner decision

The private sidecars are objects in the R2 bucket `singlet-beta-private`, keyed
`[prefix/]<GSE>/<GSM>/genotype/cellsnp/cellSNP.{base.vcf.gz,samples.tsv,tag.AD.mtx.zst,tag.DP.mtx.zst}`, written
by the shipper through the `singlet-beta-private-ingest` Worker. With `CAMPAIGN_SHIP_ONE_PRIVATE=1` a sample is
instead a single `<GSE>/<GSM>/private.tar` whose `private_keys` entries carry `archive`, `offset` and `bytes`,
and raw cellsnp may be superseded by a `private/compact/snp.cmx` bundle — so `done.jsonl` must be consulted for
which form each sample has. The `private-sidecars/` path named in the study README was the older Clipper-side
drain route and was superseded on 2026-11-09.

**This partly answers §5.7, and partly sharpens it.** The ingest Worker has **no read route for genotypes at
all**, and decision D-209 of 2026-12-14 states that genotypes, allele counts and other private data stay
unreadable, with only held `.s1` files of approved samples readable. So there *is* a documented policy, which
§5.7 did not credit — the review found no access-control documentation and one exists. What §5.7 says about
retention limits, encryption at rest and a breach plan stands, and the questions in §5.8 are unchanged.

### 11.2 The consequence: compute aggregates at the source, never by granting read access

D-209 closes the obvious route for the duplicate-donor rate that §5.6 approved — a consumer reading the bucket
— and the right response is not to seek an exception. **The aggregate must be computed where the data already
is**, inside the pipeline on the cluster, with only the summary leaving. That is a better design than the one
§5.6 implied: it needs no new read credential, no new copy of the genotypes, and no widening of who can read
the store. Any proposal that begins "grant a read-only R2 key" should be treated as the wrong shape.

The same applies to the cell-line authentication study. It cannot run as written without the owner's explicit
approval and a bucket-scoped read-only key, and that approval should be declined in favour of running the
scoring inside the pipeline.

### 11.3 No public germline reference exists

Searched and not found: a usable public CCLE germline or SNP-array genotype table at the 1000G panel sites.
DepMap's public merged mutation calls are germline-filtered; raw WGS/WES is controlled access under dbGaP
phs003444; the CCLid Zenodo record carries SNP6 B-allele-frequency matrices rather than genotype calls. The
study therefore falls back to cross-sample clustering, and `04_genotype.py` now takes `--cluster` by default
with `--ref-npz` available if a table is ever obtained.

### 11.4 The study's headline number would not have been defensible as designed

Five methodological problems, all worth fixing before anyone runs it:

1. **Cluster mode is circular.** With no external truth, a mislabelled majority validates itself. The 1000G
   panel gives cross-sample evidence only.
2. **A line appearing in one study has no reference**, so it can be scored on expression and sex alone.
3. **The exclusions bias the rate in the worst direction.** Dropping iPSC lines and primary cultures without a
   DepMap profile removes exactly the populations most prone to identity drift. The headline therefore
   describes established DepMap-profiled lines only, and must say so, with the waterfall counts and a
   sensitivity bound treating the excluded samples as all-correct and as all-wrong.
4. **"Flag only on agreement of two of three" is too conservative for a headline.** Sex evidence fires only for
   a female line showing Y expression, and an expression rank outside the top 5 is noisy for derivatives, so
   recall is low. Report single-evidence counts as "suspected" beside the two-of-three "misidentified".
5. **An overwhelming genotype mismatch overrides on one line of evidence** and can inherit a wrong
   same-individual link from Cellosaurus.

### 11.5 An open definition

"Informative sites" is not defined in the study README. It is implemented as sites with depth >= 1 and a called
genotype in both lines; if it was intended to mean sites where the two lines *differ*, the per-1,000 margin
thresholds would need rescaling. The thresholds themselves were fixed before any data was seen and must not be
tuned afterwards, so this needs settling before the first run, not after.

## 12. S1 findings: the vocabulary, built

`perturbation_status`, `perturbation_modality` (15 values) and `control_label_source` are computed in
`sample-facts.ts` from rows already loaded — **zero D1 writes** — with `FACTS_LAYOUT` bumped to 5. The wire
layout is unchanged: `PERTURBATIONS`, the bitmask, `cube.ts`, `contrast.ts`, `workers/data/src/cidx.ts` and the
clients were all verified untouched, and `perturbation` is marked deprecated rather than altered.

**`none` is unreachable until someone licenses it**, which is the intended behaviour. It requires a row in a new
optional table `study_design_class` (`schema/048_study_design_class.sql`, written and **not applied**, ~3,144
rows). Until that table is applied and filled by an annotation job over study text and curated designs, **no
sample is `none`** — absence stays `unknown`. The only other write needed is a `facts_epoch` bump afterwards.
`control_label_source` needed no write at all: a control row's `agent` column already holds the cleaned
control-level text, normalized (DMSO appears as "dimethyl sulfoxide").

**One behaviour change to watch at review:** samples whose only perturbation rows are natural genetic variants,
*including their wild-type controls*, drop from `control` to unknown. That is correct — they were never an
intervention — but it will move counts.

### 12.1 What is actually inside the 19.5M-cell `other` bucket

Read from the live facets rather than D1, so it is sample-level and the top 40 agents only. Of the 2,862
samples holding any `other` row, 12.3M cells are untreated control and 7.2M perturbed — **most of the bucket is
controls of an unclassified agent**, which is why it inflates so fast.

- **Mistyped but already grounded** (they carry a ChEBI or PR id): retinoic acid, cannabidiol, tacrolimus,
  azithromycin, dexamethasone, sirolimus, BMP4, IL1a, TNF. These belong under small molecule or cytokine and
  can be reclassified by id prefix alone — no model, no judgement.
- **Needs the new types**: CD3/CD28 (~450k cells) is antibody stimulation; axi-cel and tisa-cel are cell
  therapy; sleeve gastrectomy is surgery; hyperoxia, E2 depletion and perfused-vs-not are physical.
- **Not agents at all**, and this is the interesting part: "culture condition A/B/D (undefined code)", "regimen
  BD (code not expanded)", "naive", "culture", "chemotreated", "HEP14", disease states ("inactive ulcerative
  colitis", "del(5q)", "non-del(5q)"), genotypes ("TTNtv/+"), and "oligomeric tau". These are not
  under-classified agents — they are *the wrong kind of thing in the field*, and no vocabulary extension fixes
  them. They need either a disease/genotype home or removal.

The reclassification is a re-annotation rather than a mapping change and was deliberately not done here. A
row-level count needs D1.

### 12.2 Two corrections to this proposal

- The CELLxGENE suspension table has **26 rows, not 30**. Schema 7.1.0 was fetched and the MUST list in §3
  matches it.
- **The suspension derivation buys far less than §3 implies.** The table determines a value for about half the
  assays *in the spec*, but nearly every reads-proven assay in this catalog is 10x, which permits both cell and
  nucleus. In practice the derivation resolves Visium → `na` and almost nothing else. The 23M ambiguous cells
  therefore still need the expression classifier; the table does not close them. §9's reading of this was
  optimistic.
- `perturbation_status` stores no `unknown` value on purpose: set fields already treat "unknown" as "no value",
  so a stored one would collide. The facet renders it as "not recorded".

## 13. S6: the live 500s on /api/cells, and their actual cause

### 13.1 The bug

`functions/_shared/cells/sample-facts.ts:439` reads:

```ts
.catch(() => epochMemo?.epoch ?? Promise.resolve("0"));
```

with `epochMemo = { at: now, epoch: p }` assigned on the next line. The intent is "on a D1 failure, fall back to
the last epoch this isolate read". The effect is the opposite: the `.catch` callback runs *after* the
assignment, so `epochMemo.epoch` **is `p`** — the very promise being settled. Returning it from its own
rejection handler is a chaining cycle, and V8 rejects with a `TypeError`. **Verified by reading the code and
reproduced in node.**

Three things make it bite hard:

1. The rejected promise is **memoized for `EPOCH_CHECK_S` (300 s) per isolate**, so one D1 hiccup poisons that
   isolate for five minutes.
2. `functions/api/cells/index.ts` awaited `factsEpoch(env.DB)` **outside any try/catch**, to build the cache
   key — and `errorResponse`'s 503 handling wraps only the query path, which sits after it. So the rejection
   escaped as a bare `error code: 1101`.
3. Because it is per isolate and sticky, failures arrive in **bursts** and then stop. That is exactly the
   pattern observed from this machine: five of seven calls failing, including a trivial control query, then
   recovering.

So a transient, recoverable D1 read error was being converted into five minutes of hard 500s on the catalog's
main search endpoint. The guard in §13.2 removes the 500; **the root fix is one function** and is applied in
this branch.

### 13.2 What was hardened

- `atlas-index.ts`: an 8 s fetch timeout; at most two retries with full-jitter backoff, on network errors, 429
  and 5xx only and never on 4xx; a single-flight `current.json` read per isolate, refreshed 0-20 s late so
  isolates that started together do not roll over together; a 5 s failure cooldown so a burst of requests is
  not a burst of retries; an isolate that already holds an index keeps serving it when a newer version cannot
  be fetched; and malformed JSON, a bad version or an undecodable object now raise a typed
  `IndexUnavailableError` instead of escaping.
- A new `reliability.ts`: `safeEpoch` never throws — an unreadable epoch now means the request skips the edge
  cache rather than failing — and `guarded()` wraps the `index`, `fields`, `atlas`, `slice` and `export`
  routes so any escaped exception becomes a 503 with a short JSON body and `Retry-After`. The `fields` and
  `atlas` routes carried the same unguarded `factsEpoch` and are fixed too.
- Tests cover a 5xx (exactly three calls), a 404 (no retry), a network error, malformed `current.json`, a
  malformed directory, retry recovery, the cooldown, and the route with D1 and the index both down.

### 13.3 What is *not* established

The index fetch was never the problem: `current.json` returned 200 in 0.3 s naming version
`20261216T1320Z-6ff95e11`, and the 168 KB directory and both objects (3.4 MB and 0.7 MB) returned 200 in
0.1-0.2 s, immutable and edge-cached. The `workers/data` block rules are **not** implicated — `policy.ts`
blocks only exact `withdrawn.json` keys and `s1/(m|cells)/GSE*` and `s1/(s|a)/GSM*`, and `s1/cidx/*` is a
separate route.

And **the production trigger was not observed**: 34 paced probes gave 30 of 30 valid calls returning 200. The
chaining cycle is proven in code and in node, but whether D1 actually errored during the observed burst is not
proven. Before calling this closed, someone should check the Pages Functions logs for "Chaining cycle detected"
or D1 errors around 2026-12-16. The fix is correct either way — the `.catch` is wrong regardless of how often
it fires.

### 13.4 The same shape, elsewhere

- `resolveIdentity` also performs a D1 session lookup, and other `/api/*` routes call it outside a try/catch.
  The same class of transient D1 error would escape there as a 1101 too. Not fixed here; worth an audit.
- `errorResponse` in `http.ts` emits 503 without `Retry-After` of its own; the new guard supplies it.
- A stale comment in `atlas-index.ts` claims the summary has 1.5M rows. The live index has 847,927 rows plus
  23,125 samples, so isolate memory is not a concern and was never the cause.

Deploy surface: **Pages only.** Nothing in `workers/data` changed.

## 14. S3: contrasts, and an honest recurrence count

### 14.1 Built

`differences()`, `FAMILIES`, `matchedOn`, `curatedOffers` and the `design` logic are untouched, as intended.
`suggestControl` is now a thin wrapper over a new `suggestControls` that accumulates every candidate instead of
returning the first, so the old behaviour and the old test survive unchanged. All new response fields are
additive: `controls[]` (rank, tier, tier_name, why, where, confounds, cells, samples, studies, design,
shared_studies), a `confounds[]` list of `{id, severity, note}` over the four ids `study`, `vehicle_exposure`,
`donor_pool` and `donor_status_unreliable`, and a `donor_pairing` block. The `"control"` and `"genetic"` string
matches were left exactly as they were, so S1's deprecated alias keeps working.

Two behaviour changes worth watching at review:

- **A filter naming both a disease and a perturbation used to return healthy donors; it now ranks the vehicle
  control first and healthy donors second.** That is the right order — the vehicle arm differs in the
  intervention alone — but it changes what the panel suggests for a real class of queries.
- **A candidate naming a value the catalog lacks is now trimmed or dropped rather than fatal.** The old code
  threw when, say, no "mock control" existed. If no candidate survives, the original error is rethrown.

Tier 4 is implemented **within a study only**: it takes donors with a sample in the case group and another
outside it, carries cell-level filters over and negates sample-level ones. It needs a sample-level filter in
the case group, or there is no "other arm" to find. Cross-study pairing returns an explicit
`{available: false, reason, requires}` rather than silently empty, as briefed — the key does not exist and §5.6
refuses to publish one.

### 14.2 The recurrence numbers, and what they do to §5's claim

Measured on a **sample** — 1,657 curated contrasts from 786 studies, harvested through the live
`/api/workspace/contrasts` over about 100 keyword queries, not the full catalog — with dose and time stripped
and the obvious synonyms folded:

| | count |
|---|---|
| distinct contrasts | 712 |
| recurring in >= 2 studies | 19 |
| recurring in >= 3 studies | 5 |
| recurring in >= 5 studies | 4 |

Top groups: **tumour vs adjacent normal, 10 studies**; idiopathic pulmonary fibrosis vs healthy, 7; COVID-19 vs
healthy, 7; Alzheimer's disease vs healthy, 5; after vs before chemotherapy, 3. Dexamethasone vs vehicle
recurs in only 2.

**This is more modest than §5 claimed.** That section was written as though replicated contrasts were abundant
and reached for "a contrast replicated in nine independent studies" as the motivating example; in a broad
sample only four reach five studies and only one reaches ten. The matching is deliberately conservative —
"COVID-19 severe" and "severe COVID-19" still land apart — and the full catalog will be higher, so this is a
floor rather than an estimate. But the honest framing is that the capability is valuable for a **handful of
heavily replicated contrasts**, led by tumour vs adjacent normal, rather than a broad layer over the catalog.
The long tail of 712 distinct contrasts is itself the finding: most curated designs are unique to their study.

### 14.3 A better key already exists in the data

`design_contrast` already stores `factor_type`, `kind` and `status`, and there is a `design_contrast_attr`
table holding shared and differing attribute relations per contrast. The current aggregation does not use any
of it, because the facts snapshot does not carry those columns and `sample-facts.ts` belonged to another
workstream. **Keying recurrence on factor type plus normalised levels, and taking match/differ from the curated
relations rather than recomputing them, is the obvious next step** and would raise the counts above. Nothing
needs to be invented for it; it needs plumbing through the snapshot.

### 14.4 Left for follow-up

`ContrastDesign.tsx` is unchanged and does not yet render `controls`, `confounds` or `donor_pairing` — the API
is ahead of the panel. The MCP `build_contrast` description and the Python and R clients are not updated.
Returned filters split long value lists over an `or`, because `parseWhere` caps a leaf at 100 values and a
client must be able to send the filter back. The recurrence browser is at `/contrasts`
(`src/pages/RecurringContrasts.tsx`), reached by one lazy route line in `src/App.tsx`.

## 15. S2: the rail, rebuilt around search

**Synonyms never reached the client** — they lived in `facts.synonyms` server-side and stopped there, which is
why "Treg" found nothing. The atlas header now carries, per term the page lists, `term_syn` (synonyms that
differ from the label, at most 8 per term and 48 characters each), `term_anc` (ancestors, general first, at
most 6) and `anc_labels`. Ancestors are ordered by how many in-use terms sit below them, because the closure
carries no depth. **The payload growth on the real atlas is unmeasured and must be checked on the first
preview.**

Find now ranks label, then id, then synonym: "cytotoxic" reaches the CD8 call, `CL:0000625` and `CVCL_0004`
resolve as ids, each hit shows its cell count and a line like `matches "treg" · T cell`, and Enter opens the
tree at that call. It spans cell type, tissue, organ, disease, cell line, agent and sorted population.
"healthy" now finds `PATO:0000461`, relabelled "healthy donors (normal)".

The rest, in brief order: coverage sub-lines on each folded head ("recorded for 16% of cells"), shown only
while nothing is set; **bars rescaled against recorded cells** — an Age bin holding 8% of all cells was an 8%
bar and is now 50%, with the not-recorded row still measured against the whole; absence split into three kinds
with the row always present and last, the 96.7M-cell Perturbation row now visible, the four `NO_NOT_RECORDED`
fields no longer hiding theirs, and a note under the headline naming what a selection excludes; shallow trees
for cell type (empty calls skipped and children promoted, a two-parent call listed under both with the second
marked "also under X", counts de-duplicated) and anatomy; disease as 11 keyword headings rather than a MONDO
tree; development stage as 6 ordered bands beside the unchanged histogram; assay and sorted population left
flat; ids in the hover title only; no provenance markers.

### 15.1 Five things to look at before this ships

1. **Disease headings and stage bands are matched by keywords in labels and ancestor labels, not by
   hand-picked MONDO and HsapDv ids.** Ids could not be verified offline. This is the crudest part of the
   change and needs a pass against live data — a mis-bucketed disease is worse than no heading.
2. **The Organ panel is now redundant on the page.** Tissue lists values under checkable organ rows, so Organ
   duplicates it — a direct consequence of my instruction to remove no panel until the docs land. One of the
   two should go in the next pass, and §2 already says which.
3. **An organ's "checked cells" can read 0 while the organ is partly checked**, because a sample with any
   unchecked value is out under the existing rule. That is the existing semantics applied consistently to a
   new row type, and it will read as a bug to users.
4. **Unchecking "not recorded" on cell line and perturbation is now possible** where it was not before. Round
   trip tests were added to the filter-equals-count test.
5. The new UI uses inline styles in `parts.tsx` because `src/styles/finder.css` was outside the owned set.
   Works, untidy, should move.

Not built, and deliberately: no "Any disease" pin, no chemistry kit relabelling (`chemistryLabel` already reads
3' and 5'), no copy-id button, no nesting of tissue below organ level, and no panel removed. Nothing was
checked in a browser.

## 16. S4: the four checks, measured — and one of them retracted

### 16.1 The assay check is not a check (G40 and §15.3 retracted)

The plan proposed comparing "assay as stated" against the assay detected from the reads, and called it a free
independent check. **It is not independent, and the measured 0.0% disagreement over 153,235,673 cells is a
tautology.** Verified in the code:

- `functions/_shared/beta-catalog.ts:237` writes
  `protocol = COALESCE((SELECT q.protocol FROM sample_qc q WHERE ... AND q.protocol <> ''), excluded.protocol)`
  — so `gsm.protocol` *prefers the chemistry detected from the reads*.
- `catalog-refresh.ts` then groups `assay_family` from `gsm.protocol`.
- And the comment at `beta-catalog.ts:329` is explicit: `protocol_source_label` is "the chemistry label a
  sample arrived with (**the previous pipeline's read-derived inference**) once Beta's own call replaces it."

So both sides of the comparison descend from read detection, and even the field that looks like the stated
value is a *prior inference*, not an author claim. **There is no author-stated assay field in the catalog.**

Two consequences beyond the retraction. First, this explains the audit finding in §2 that Assay and Chemistry
have identical counts across all eight values — they are the same measurement, which strengthens the case for
collapsing them. Second, and user-facing: **the panel labelled "assay as stated" is mislabelled.** It does not
carry what the authors said. That should be renamed or removed before anything else in this proposal ships,
because it is a claim about provenance that the data does not support.

A real stated-assay check needs the GEO text, which the catalog does not keep in a field. The assay axis is
therefore recorded as **not yet measured**.

### 16.2 What the other three checks measured

**Sorted gate — the problem is much wider than the three cells I sampled.** All 40 gates with >= 100k cells
were run and the three hand-computed ones reproduce exactly. Only **9 of 40 gates reach 80%**, and **5 sit at
0%**:

| gate | same-or-finer | the sink |
|---|---|---|
| leukocyte | 89.2% | — |
| T cell | 88.8% | — |
| microglia | **7.5%** | 80.8% `cultured cell` |
| pluripotent stem cell | **0%** | 94.6% `cultured cell` |
| embryonic stem cell (CL:0002322) | **0%** | 92.7% `cultured cell` |
| goblet cell | **0%** | 100% `cultured cell` |

`CL:0000010 cultured cell` is a systematic sink, not a quirk of stem cells. Three PBMC and bone-marrow gates
are composite and were flagged as such rather than counted as failures.

**Sex stated vs called — 3.3%, above the literature.** 4,350 samples across 415 studies state a sex; of 4,292
decisive samples (>= 90% of >= 50 sexed cells agreeing), **141 are called the opposite sex**, and **65 of 411
studies have at least one**. The cell-level opposite rate is 3.9%. Published label-error rates run 1-2%, so
this is high, and it is consistent with the existing benchmark's 97.0% sample agreement. The 141 are listed in
`scripts/benchmarks/out/curation-checks.json`. A disagreement does not say which side is wrong. Per donor is
impossible — `donor_id` covers 11% of cells — so the unit is the sample.

**Suspension text vs reads — 93.1%, and only partly independent.** Of 1,080 samples whose text says nuclei,
1,006 are called nucleus and 74 (811,634 cells) are not called; **none is called cell**. That is because
`build.py` withholds the call when text contradicts the reads rather than overriding it, so a true
disagreement surfaces as absence. Honest reading: the check confirms the rule is applied, not that the calls
are right.

### 16.3 Corrections to the register

- **G40 and the assay row of §15.3 are withdrawn** (§16.1).
- **G1's "98.3% actual" does not match the measured 91.9%.** Live `/api/cells/fields` still reports 73.6%
  because the fix in this branch is not deployed; the root-term filter gives 142.8M cells, 91.9%. Which of
  91.9% and 98.3% is right turns on whether unspecific calls such as `cultured cell` count as coverage —
  exactly the sink §16.2 found. **Unresolved until the branch deploys**, after which
  `coverage.cell_type` answers it directly. The 73.6% figure is the bug and should be disregarded.
- There are **15 axes, not 14** — study design was added as its own file. Four are measured (cell type, sorted
  population, sex, cells-or-nuclei) and eleven are "not yet measured", each saying why.
- No gate carries a pass mark, so `/benchmarking` reports "0 of 0 gates passed". That is deliberate: a
  consistency check has no pass threshold, and inventing one would be the same error as the 22 capabilities
  sitting at `overall: "fail"`.
- Method-class shares are null except sex, ancestry and assay, because provenance is not stored per value
  (G39, G48). The JSON says so rather than implying completeness.

### 16.4 Open

The 15 anchors the plan specified (`#anatomy` and so on) do not exist as ids; the page keeps its current ids
and maps each section to its axis file internally. Disease headings and stage bands remain keyword-matched
(§15.1). A stated-vs-called **ancestry** check is possible against `donor_ancestry` (662 samples) and was not
run — it is the cheapest remaining measurement and should be next.

## 17. Measured on the preview, after integration

Both numbers nobody could check before the branch deployed.

### 17.1 The wire cost of synonyms: +2.3%

`/api/cells/atlas`, gzipped, measured on the same minute:

| | gzipped |
|---|---|
| production | 2,405,692 B |
| this branch | 2,461,677 B |
| **growth** | **+55,985 B, +2.3%** |

S2's caps did their job — at most 8 synonyms per term, 48 characters each, 6 ancestors. 2.3% is a cheap price
for the change the usability review called worth more than every tree in the plan combined, and no further
trimming is needed.

### 17.2 G1 resolved: coverage is 98.3%, and the 91.9% was an artefact

`/api/cells/fields` on the preview, where the fix is deployed, over 155,434,928 cells:

| axis | cells with a value | share |
|---|---|---|
| cell type | 152,817,474 | **98.32%** |
| sex | 145,562,814 | 93.65% |
| ancestry | 136,993,328 | 88.14% |

So the register's original 98.3% was right. The three figures in circulation resolve as:

- **73.6%** — the bug. Summed from a facet truncated at 100 values, discarding a tail of tens of millions of
  cells. Disregard it; it is gone from this branch.
- **91.9%** — S4's workaround, not a wrong measurement but a *lower bound*. It filtered to root terms and
  counted what matched, which cannot reach a call that sits outside the chosen roots. The gap to 98.3% is
  roughly those cells.
- **98.32%** — counted over the whole dictionary excluding `unknown` and `ambiguous`, which is what coverage
  means. This is the number to publish.

§16.3's "unresolved until the branch deploys" is now closed. Note the corollary: high coverage and the sorted
gate's 0% results are both true at once — nearly every cell *has* a call, and for several populations that
call is `CL:0000010 cultured cell`. Coverage measures presence; the gate measures whether presence is useful.
Any documentation page quoting 98.3% must say so on the same screen, or it will read as a quality claim that
§16.2 does not support.

## 18. Curation rules in the daily pipeline: G20, G19, G49, G47

The extractors the Clipper job imports (`attr-extract.ts`, `sample-type.ts`) were changed, and annotation posts are now checked
against a vocabulary. Versions: `EXTRACTOR_VERSION = geo-rules-2026-12-17`, `SAMPLE_TYPE_VERSION = sample-type-2026-12-17`.
Measured offline: study texts read from `/api/gse/<id>` at under 10 requests a minute, old and new rules run on the same text.
No gold set exists, so the numbers below are counts of values, not accuracy. Every changed value is listed for review in
`scripts/benchmarks/out/curation-rules-2026-12-17.csv` (1,755 rows: sample, field, before, after, source, characteristics).

### 18.1 G20: the rule, and what it now reads

The cause was one branch of `classifySampleType`: `tissue_type` was set only from the keys `tissue` / `organ` / `source`, only
for a value in the small tissue lexicon, and only when no culture word appeared anywhere in the record. "tissue: Substantia Nigra",
"tissue: nucleus pulposus" or "body site: sigmoid" are not lexicon words, and "Cell Culture Freezing Medium" or "poorly
differentiated" vetoed the rest. The new branch reads a named place from 17 site keys (lexicon tissue at 0.8, any other place at
0.7), and declines with a reason when the record shows culture: a culture word outside reagent, storage and grade phrases, a
passage number, material from stem cells, or a cell line field naming a line code that did not resolve ("WM989 A6-G3"). A named
site whose material was passaged reads as `primary cell culture` (0.75). Values that describe cells, lines, organoids or sample
codes ("dermal fibroblasts", "Pdo", "MOSR11") are not places.

| G20 set (all 210 studies, 1,699 samples, 11,185,598 cells) | before | after |
|---|---|---|
| samples with `tissue_type` | 0 | 1,420 |
| cells in those samples | 0 | 9,552,818 (85%) |

Still without a source: 186 samples whose record shows culture (declined `culture_evidence`), 46 whose site field names cells
(`not_a_site`), 47 with no site key at all. In a review of 90 random added values, each sample's own record names the place or material sampled ("CSF" and "urine" count);
two false readings found in review ("tissue: Pdo", a site plus an unresolved iPSC line) were fixed before these counts.

### 18.2 G19: where tissue is missed

100 random studies of the G19 set (549 samples, 4.24M cells) say the gap is mostly not extraction:

- 307 of 549 samples already have an extractor `tissue` row; the value is verbatim and has no ontology term. 62 distinct values,
  led by organoids ("cortical organoid" 51), cell populations ("T cells", "CAR T"), tumours ("GBM biopsy", "melanoma") and
  a few plain tissues ("nasal polyp", "fetal eye", "buffy coat"). Mapping those to UBERON happens in the job's value map, not here.
- 242 have no tissue row: 103 are cell lines, 24 organoids, 13 typed as tissue without a site key, and 102 carry nothing typed.
  52 of those name a tissue only in the title or source, mixed with cell words ("Head and Neck Tumor infiltrating lymphocytes").

Rules added for the clear cases: a tissue named alone among sampling words ("normal lung", "Lung Biopsy", "skin-derived",
"Primary airway cells") reads as that tissue at 0.8, where it was verbatim at 0.7; a sorted cell type that is itself a lexicon tissue
("cell type: peripheral blood mononuclear cell") gives a tissue row; "peripheral blood mononuclear cells" folds to PBMC instead of
three tissues (which read as none).

| G19 sample (549 samples) | before | after |
|---|---|---|
| tissue row | 300 | 307 |
| tissue row placed in the lexicon (≥ 0.8) | 1 | 18 |
| `tissue_type` | 297 | 414 |
| cells with `tissue_type` | 2,363,193 | 3,341,620 |

Control: 30 random studies outside both sets (372 samples) are unchanged on every field.

### 18.3 G49: declined values carry a reason

`extractAttrs` returns `declined: {attr, key, value, evidence, reason}[]` and `classifySampleType` returns
`declined: {property, reason, key, value, evidence}[]`; reasons are the closed lists `DECLINE_REASONS` and `TYPE_DECLINE_REASONS`.
`rows`, `facts` and `cellLines` keep their shape, so `annotate_extract.mts` reads them unchanged. Over the 3,281 samples read, the
commonest: unresolved cell line 309 samples, culture evidence 212, sample type that names no line 121, unparsed age 98, site that names
cells 80. `sampledSiteCondition` and `controlLabelSource` are exported from `cells/sample-facts.ts`; the read path calls them and
its output is unchanged. Two literal backspace bytes in regexes (one in `main` since 2026-12-04, which made the cell-line guard
never match) are fixed, and a test now fails on any control character in `functions/_shared`.

### 18.4 G47: annotation posts checked against a vocabulary

`functions/_shared/annotation-vocab.ts` holds the attribute names, the closed value lists and the ontology id rules for
`sample_attr`, `sample_term`, `sample_property` and `sample_perturbation`; unknown ids are probed against `ontology_term` (an
ontology not loaded there is left unchecked). `POST /api/ingest/sample_attr` checks every post: with `ANNOTATION_VALIDATION =
report` (the default in `wrangler.toml`) it writes and lists the issues in the response; with `enforce` it refuses the post with
422 and writes nothing. A request can ask for `enforce` but not loosen it. `POST /api/ingest/annotations-check` checks rows of any
of the four tables and writes nothing. The Clipper job writes its annotation tables with SQL, not through these routes, so it is
covered only if it calls the check route.

### 18.5 Ancestry: stated against called (§16.4)

`node scripts/benchmarks/curation-checks.mjs --only ancestry` was run against the public API on 2026-12-17 (result in
`scripts/benchmarks/out/curation-checks.json`). 646 samples in 45 studies state an ancestry; 540 are decisive (at least 50 called cells, 90% in one group).

| | samples |
|---|---|
| stated and called agree | 503 (93.1% of decisive) |
| disagree | 37 (6.9%), in 11 studies |
| called admixed, stated one group | 43 |
| too few called cells | 61 |
| stated two ancestries | 2 |

24 of the 37 disagreements are stated European and called Latin or Admixed American, 15 of them in two studies (GSE269335 9,
GSE266616 6): a record that gives race and not Hispanic ethnicity reads this way, so these are not shown to be errors. No sample was
`mixed`: every sample's called cells share one group, so the call is per donor or per sample, not per cell. Jewish Israeli, Middle
Eastern and Indigenous American (16 samples) have no group in the five-population panel and are listed as not comparable.

### 18.6 What a re-run writes

The job does not decide what to redo from the extractor versions: `annotate_meta.py` marks a sample pending when its ledger
`VERSION` (`annotate-meta-2026-11-25`), text hash or groups change. Raising the two constants here changes nothing until the job
raises its own `VERSION` or reads them. Estimates, with `write-cost.ts` weights (`sample_attr` 5, default 4):

| scope | samples | rows billed (estimate) |
|---|---|---|
| G20 only | 1,699 | about 50,000: 2,840 new `sample_property` rows (×4), every extractor `sample_attr` row rewritten because `extractor_version` is in the job's diff (about 5,900 ×5), ledger and `gse_meta` |
| whole catalogue, forced | about 23,000 | about 540,000: `sample_attr` about 80,000 ×5, ledger about 92,000, `sample_property` changes up to 36,000, `gse_meta` 12,600 |

Both are inside the 1.5M daily ingest budget; the full run is about $0.50 past the monthly allowance. Dropping `extractor_version`
from the job's `sample_attr` comparison would cut the forced run to the rows whose values change.

### 18.7 Unverified

- No gold set: 90 added `tissue_type` values were read by one reviewer; the other 1,330 were not.
- The catalogue total behind the full-run estimate (about 23,000 samples) and the ledger row weight are approximate.
- Why plain values in G19 ("peripheral blood", "nasal polyp") have no term was not traced; it may be the job's value map or
  samples not yet re-annotated.
- `/api/gse/GSE220243` answered 500 once, then 200.

### 18.8 Decisions

Taken in this session, since nobody could answer them. Each can be reversed.

1. **The job re-runs on a rule change.** `annotate_meta.py` should record `VERSION|EXTRACTOR_VERSION|SAMPLE_TYPE_VERSION` in
   its ledger, so a sample whose rules changed is redone. Without that, this PR's G20 and G19 gains never reach D1.
2. **A version change alone writes nothing.** `extractor_version` leaves the job's `sample_attr` comparison, as `version` already
   does for `sample_property`. It is still written on rows whose values change. 1 and 2 ship together: 1 alone rewrites every
   extractor row (about 400,000 billed rows); together a rule change costs the ledger (about 23,500 rows, weight 4: 94,000) plus
   the rows whose values change (G20 alone: about 15,000). For this PR that is about 110,000 rows, under $0.11 past the allowance.
3. **The job checks before it writes.** Before its SQL writes it posts its new rows to `/api/ingest/annotations-check`
   (at most 2,000 rows a call and 10 calls a minute), leaves flagged rows out and logs them. `ANNOTATION_VALIDATION` stays
   `report` until a full run of the job logs zero issues; then it becomes `enforce`. Turning it on now would refuse posts at a
   rate no one has measured.
4. **Passaged material from a named site reads as `primary cell culture`.** The record says the cells were grown and
   passaged, which `tissue` would hide; the value is already in the closed `tissue_type` list. The site itself stays in the
   sample's `tissue` attribute, so a tissue search still finds the sample.

The job changes (1 to 3) belong to the singlet-agents session that owns the job; nothing here depends on them, and merging this
branch changes nothing in D1 until they land.
