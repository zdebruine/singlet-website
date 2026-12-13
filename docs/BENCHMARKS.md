# Benchmarking pages

`/benchmarking` has two parts that are never mixed:

- **Annotations** (`#annotations`): per-cell label accuracy, shown with the .s1 format (`AnnotationsPanel`).
- **Engine** (`/benchmarking/<capability>`): Singlet 1.0.0, a development build of the engine, under a banner (`EngineBanner`) saying
  it measures the engine on benchmark reads.
  Per-capability pages at `/benchmarking/<capability>`. Data: `public/data/benchmarks/<capability>.json` and `index.json`.

`/benchmarks` and `/validation` redirect to `/benchmarking` (`public/_redirects` and `src/App.tsx`).

## Engine

- Results follow contract 1.x (Singlet-Bio/singlet `bench/public/CONTRACT.md`). To publish, copy `bench/public/results/*.json` and
  `bench/public/notebook/singlet_benchmarks.ipynb` into `public/data/benchmarks/`, then rebuild the index from the files:
  `node scripts/benchmarks/build-index.mjs`. The site trusts each metric's `pass` and rolls up status the same way the contract does.
  A capability without a readable file shows "Benchmark in progress".
- Hero copy and competitors: `src/lib/benchmark-capabilities.ts`. Hero copy describes the engine as measured, or a goal, with no
  release label (a test checks this).
- Contract 1.1: a `pareto` figure is drawn as the quality-vs-cost chart; without one the page derives it from the first
  accuracy/agreement metric plus `resources[]`. The optional `reach` list (`{tool, output, supported: yes|no|partial}`) adds a Reach panel
  and a hub matrix.
