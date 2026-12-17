# Search interpreter eval

Scores the AI step of search (`functions/_shared/interpret.ts`) against hand-written queries,
so a prompt or model change is a measurement, not a guess.

```bash
# 1. fetch production's vocabulary rules once (not committed)
npx wrangler d1 execute singlet-catalog --remote --json \
  --command "SELECT field, priority, grp, match_type, pattern FROM vocab_rules ORDER BY field, priority, rowid" \
  | node -e "process.stdout.write(JSON.stringify(JSON.parse(require('fs').readFileSync(0,'utf8'))[0].results))" \
  > scripts/search-eval/.rules.json

# 2. start the forwarding Worker (uses your wrangler login; remote Workers AI, costs fractions of a cent)
npx wrangler dev --remote --port 8799 --config scripts/search-eval/worker/wrangler.toml

# 3. in another terminal
npm run eval:search -- --prompts v1,v2 --models @cf/meta/llama-4-scout-17b-16e-instruct,@cf/meta/llama-3.3-70b-instruct-fp8-fast
npm run eval:search -- --set golden-nl --prompts v2 --models @cf/meta/llama-4-scout-17b-16e-instruct
```

* `golden.json`: keyword-style queries (what the vocabulary parser mostly answers alone).
* `golden-nl.json`: sentence-style queries (the ones that can reach the model). Its expected `q` terms are
  deliberately synonyms the model may not use; read the `core_fields_*` columns.
* `v1` is the original prompt (about 2,200 input tokens), `v2` the compact one now in production (about 950).
* `--plain 1` skips JSON-schema mode, as production does for models that lack it (Llama 3.1 8B).
* Columns: `fully_right` = raw model output; `after_validation` = after `validateModelReading` + merge;
  `production_flow` = parser alone when it is sure, else validated model reading; `core_fields_*` ignore `q`/`cell_type`.

## Results (2026-10-16)

| model | prompt | input tokens | $ per model call | keyword set (production flow) |
|---|---|---|---|---|
| Llama 3.3 70B | v1 (before) | 2,186 | 0.00080 | 26/39 |
| Llama 3.3 70B | v2 | 1,011 | 0.00046 | 26/39 |
| Mistral Small 3.1 | v2 | 1,016 | 0.00039 | 26/39 |
| **Llama 4 Scout 17B** | **v2 (now)** | **939** | **0.00030** | 26/39 |

Llama 3.1 8B (no JSON-schema mode) scored 13/39 raw, Llama 3.2 3B 1/39, Qwen3 30B burned about 450 output
tokens on reasoning and scored lower, gpt-oss-20b returned nothing usable through the binding.

## Cell questions (`scripts/search-eval/cells/`)

Scores the reading of a cell question (`functions/_shared/cells/nl.ts`, `nl-compare.ts`): the vocabulary step only, offline, on an
atlas fixture, with no model call. CI runs it (`src/test/cell-question-eval.test.ts`).

```bash
npm run eval:cells                              # by question type, dev and held-out apart
npm run eval:cells -- --fail                    # and the dev questions it gets wrong (--held adds the held-out ones)
npm run eval:cells -- --set fresh               # the questions written after the reader was built
npm run eval:cells -- --reader baseline         # the reader as it was before (nl-baseline.ts)
npm run eval:cells -- --base cells/baseline-results.json   # what changed against the baseline
npm run eval:cells:fixture                      # rebuild src/test/fixtures/cell-atlas.bin.gz from singlet.bio's /api/cells/atlas
```

* `questions.json`: 181 questions with the filter written by hand, in 12 types (single filters, synonyms and abbreviations, drugs,
  genes, negation, ages, OR across fields, two-sided comparisons, matched controls, amounts and balance, typos, impossible requests).
  Every third question of each type is held out; changes are made against the rest, and `--fail` prints only those.
* `questions-fresh.json`: 59 questions written after the reader scored 181/181, scored once before any change (`fresh-first-look.json`).
  It is the honest measure of questions the reader was not built against.
* A question is right when its filter (both groups, in order, for a comparison), the words it must show as not used, and its amount,
  balance and matching are right, and no word was dropped without being shown.
* The fixture is the public atlas with study titles and per-sample QC columns removed. It keeps up to 8 synonyms a term and 6 ancestors,
  so it reads a little less than the site: on 2026-12-17, 155 of 157 readings agreed with the deployed reader (`live.mjs`, one request
  every 6.5 s); the two that did not were synonyms the fixture trims ("lung tumor", "lungs").

| type | questions | right before (2026-12-17) | right now |
|---|---|---|---|
| single | 16 | 13 | 16 |
| synonym | 25 | 16 | 25 |
| drug | 13 | 0 | 13 |
| gene | 11 | 3 | 11 |
| negation | 14 | 6 | 14 |
| age | 15 | 11 | 15 |
| or | 12 | 7 | 12 |
| compare | 21 | 0 | 21 |
| matched | 15 | 0 | 15 |
| amount | 12 | 7 | 12 |
| typo | 14 | 1 | 14 |
| impossible | 13 | 10 | 13 |
| **all** | 181 | 74 (41%) | 181 (100%) |
| fresh set | 59 | 23 (39%) | 49 (83%) at first look, 54 (92%) after general fixes |
