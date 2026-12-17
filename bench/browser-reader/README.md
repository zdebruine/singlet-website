# In-browser reader benchmark

An internal page that measures how many cells a desktop browser can fetch, decode and process from the public atlas. It is not linked from the site, is not part of the production build (`vite build` only bundles what `index.html` imports) and is never deployed.

What it does:

1. `make-pool.mjs` queries the public `/api/cells/slice` endpoint and the cell-index plan blocks on `data.singlet.bio` (anonymous, no key) and writes `pool.json` (cells per sample plus each sample's member layout). `--where` picks the cohort; the default is T cells.
2. The page reads N cells of the pool by HTTP range, decodes the pz2 chunks with the site's own decoder (`workers/data/src/pz2.ts`) and plans the reads with `planGather` (`workers/data/src/gather.ts`).
3. It times two compute stand-ins: pseudobulk sums per replicate with a per-gene Welch test on log-CPM, and per-cell scoring of 50 gene sets of 100 genes. These are stand-ins for cost, not validated methods.

Run it locally:

```
npm install
node bench/browser-reader/make-pool.mjs
npx vite --port 8080
# http://localhost:8080/bench/browser-reader/index.html?sizes=1000,5000&reps=3&where=main&auto=1
```

Parameters: `sizes`, `reps`, `where=main,worker,pool4` (main thread, one Web Worker, or four workers sharing the cohort), `hold=1,0` (keep decoded cells, or compute per chunk and drop), `members=exon|both`, `rank=1` (add a rank-based scoring variant), `pool=dense`, `contig=1`, `replay=1` (first repeat reads the network and stores reads in the Cache API, later repeats replay them locally), `rep_f` (replicate a smaller cohort to load-test memory and compute), `cap` (MB, default 1000), `step` (seconds, default 120).

Results appear in the table and in `window.__results`.
