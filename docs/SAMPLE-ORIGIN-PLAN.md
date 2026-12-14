# Sample origin: plan (2026-12-14)

A plan only; nothing here is built. It answers the owner's review of 2026-12-14 (item 25): Tissue type and Sample kind overlap, the
relationship between them is unclear, and "tissue" could say more (PDX, fresh or preserved, paraffin-embedded).

## What the two fields hold today

Both come from one function, `classifySampleType` in `functions/_shared/sample-type.ts` (version `sample-type-2026-10-28`, run by
`scripts/sample-type/backfill.ts`, stored in D1 `sample_property` with the GEO text each value came from as evidence). It reads only the
sample's own GEO record: its source field and characteristics, never the title, never other samples of the study.

| Field | Values | Convention |
|---|---|---|
| `tissue_type` | tissue, organoid, primary cell culture, cell line | CELLxGENE schema 7.0.0 `tissue_type` |
| `sample_kind` | primary, cell_line, stem_cell, organoid, xenograft | the catalog's own older coarse field, kept and filled from the same evidence |

How each is decided, in order (first match wins):

| Evidence in the GEO record | `tissue_type` | `sample_kind` |
|---|---|---|
| an organoid word under a type key (organoid, assembloid, gastruloid, embryoid body, tumoroid, enteroid, colonoid, blastoid) or an `organoid` field | organoid | organoid |
| a xenograft word under any key (xenograft, PDX, CDX, PDOX) | tissue | xenograft |
| a named line grown in an animal and sampled from it (tumour, injected, implanted, orthotopic, in vivo...) | tissue | none |
| a Cellosaurus line whose category is a stem cell line | cell line | stem_cell |
| an ES or iPS line that was derived or differentiated | cell line | stem_cell |
| any other Cellosaurus line, or the words "cell line" | cell line | cell_line |
| primary culture words (primary culture, cultured primary, in vitro cultured, cultured fibroblasts...) | primary cell culture | primary |
| a tissue, organ or source field naming a tissue, and no culture, in vitro or differentiation word anywhere | tissue | primary |
| none of these | not recorded | not recorded |

So the two fields answer slightly different questions from the same evidence:
- **Tissue type** says what the material was when it was sequenced, in CELLxGENE's terms. A xenograft is tissue; a stem-cell-derived
  culture is a cell line.
- **Sample kind** says where the cells came from. It keeps xenografts and stem-cell-derived material as kinds of their own and merges
  tissue with primary culture as "primary".

### Counts (live atlas, 2026-12-14; 130.4M cells, 19,257 samples, 2,795 studies)

Atlas from `/api/cells/atlas`, counted with `src/lib/cube.ts`. Approved samples only.

| Tissue type | Sample kind | Samples | Studies | Cells |
|---|---|---:|---:|---:|
| tissue | primary | 10,096 | 1,325 | 67.68M |
| tissue | xenograft | 298 | 50 | 1.88M |
| tissue | not recorded | 37 | 9 | 0.21M |
| tissue | cell line | 4 | 1 | 0.03M |
| tissue | stem cell | 2 | 1 | 0.02M |
| cell line | stem cell | 1,289 | 292 | 9.20M |
| cell line | cell line | 754 | 200 | 5.00M |
| organoid | organoid | 1,171 | 278 | 9.73M |
| organoid | stem cell | 17 | 8 | 0.14M |
| primary cell culture | primary | 51 | 16 | 0.40M |
| not recorded | not recorded | 5,418 | 900 | 35.17M |
| not recorded | stem cell | 66 | 14 | 0.68M |
| not recorded | primary | 49 | 8 | 0.21M |
| not recorded | organoid | 5 | 2 | 0.07M |

Where they overlap and disagree:
- Of the 95.3M cells with at least one of the two fields, 98.8% sit where the rules above put them (tissue with primary, xenograft or,
  for a line grown in an animal, no kind; cell line with cell line or stem cell; organoid with organoid; culture with primary).
- "cell line" in Tissue type is two thirds stem-cell-derived material (9.2M of 14.2M cells). A visitor who unticks "cell line" to keep
  primary material also drops every iPSC-derived culture, which may or may not be what they meant.
- Xenografts are "tissue" in Tissue type: unticking nothing in Tissue type keeps PDX samples among primary human tissue.
- The rows the rules cannot produce (tissue/cell line, tissue/stem cell, organoid/stem cell, not recorded/stem cell, not
  recorded/primary, not recorded/organoid: 143 samples, 1.15M cells) are most likely `sample_kind` values written before the
  2026-10-28 rules or by another writer of `sample_property`; the code here does not say which. They are worth a review pass before
  any new field is built on them.
- 5,418 samples (35.2M cells, 27%) have neither field: their GEO records name no tissue field the rules accept and no culture or line.

## Proposed structure

Two independent axes, each a small controlled vocabulary with a parent level, so a visitor can tick a whole branch.

### Origin: where the cells came from

```
primary material
  tissue (fresh or preserved; see Preservation)
  blood and other body fluids        (from the UBERON tissue: blood, bone marrow, CSF, BAL, ...)
  primary cell culture
model system
  organoid
    tissue-derived organoid
    stem-cell-derived organoid
  xenograft
    patient-derived xenograft (PDX)
    cell-line-derived xenograft (CDX)
  cell line
    cancer or immortalized line
    stem cell line (ES or iPS, undifferentiated)
  stem-cell-derived culture (differentiated in a dish)
```

- Every node maps to a CELLxGENE `tissue_type` (tissue, organoid, primary cell culture, cell line), so exports keep the standard field.
- Each value carries the same GEO evidence as today. The split of organoids and xenografts by origin needs the evidence that already
  decides `stem_cell` (the STEM and DERIVED patterns and the Cellosaurus category) and the PDX/CDX words in the XENO pattern.
- `sample_kind` becomes a view of Origin (primary, cell_line, stem_cell, organoid, xenograft) kept for the API and MCP filters that use
  it today; the search page stops showing it as a separate panel.
- Where possible, use an existing ontology for the terms rather than inventing one: the EFO and OBI sample-type terms and the
  Cellosaurus categories cover most nodes. Which terms to adopt is an open question for the owner.

### Preservation: how the material was kept before sequencing

`fresh`, `frozen` (cryopreserved cells or snap-frozen tissue), `fixed` (methanol, formaldehyde or a fixation kit), `FFPE`.

- Nothing in the catalog records this today. The rules would read it from the same GEO fields with the same evidence rule (no value
  from silence, none from the title). Expect most samples to stay "not recorded": GEO records state it far less often than tissue.
- Cells versus nuclei is a related but separate fact (it changes which genes are seen); `functions/_shared/cohort-schema.ts` already
  has a "Cells or nuclei" attribute for cohorts. It would be a third axis, not part of Preservation.

## How the search page would present it

- One **Origin** panel in place of Tissue type and Sample kind, as a two-level tree like Cell type: "primary material" and "model
  system" at the top, the leaves under them. Ticking "primary material" alone answers the common question (no organoids, xenografts or
  lines) in one click.
- A **Preservation** panel beside it, with "not recorded" shown and counted like any other value (it means the record does not say,
  not that the sample was fresh).
- The "?" of each panel links to its docs section with the table of evidence above.
- The Studies table and the prompt for an AI assistant use the leaf names.

## Steps to build it (later)

1. Review the 143 samples the rules cannot produce and fix the writer that set them.
2. Extend `classifySampleType` to emit `origin` (the leaf) next to `tissue_type` and `sample_kind`, with tests on the existing fixtures;
   add `preservation` with its own patterns and tests. Bump `SAMPLE_TYPE_VERSION`.
3. Estimate the write (`npm run d1:estimate`) and load only the rows that change (`ON CONFLICT DO UPDATE ... WHERE value IS NOT
   excluded.value`).
4. Add `origin` and `preservation` to the cell index's sample facts (the daily `cidx-daily` job) and to `functions/_shared/cells/fields.ts`.
5. Search page: the Origin tree and the Preservation panel; docs sections; keep `tissue_type` and `sample_kind` as API filters.

## Open questions for the owner

- Should stem-cell-derived cultures count as "model system" (as above) or have their own top level?
- Adopt EFO/OBI terms for Origin, or keep plain names with a mapping table?
- Is Preservation worth a panel when most samples will not record it, or should it live only in the API and the Studies table?
