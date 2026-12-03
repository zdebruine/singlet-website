# Billing: free to start, metered by what serving costs

Status 2026-12-03: internal notes. The owner decided not to mention pricing for now: the site says only that
singlet.bio is in research preview and currently free to use, and nothing a visitor reads names a price, a cost
or an allowance (`src/test/site-pages.test.tsx` holds the main pages to that). The model below stays in
`functions/_shared/billing-model.ts` with its tests, unused by any page, for when billing is taken up again.

Status 2026-12-02: the model and its numbers are built. Nothing is enforced yet and no payment can be taken. This file says what exists, what the three steps are, where enforcement belongs, and the
decisions that are still the owner's.

## The model

The unit is the Cloudflare cost of serving a request. The data Worker already computes it for every gather, export
and row scan (`workers/data/src/cidx.ts` `estimateCost` / `actualCost`, at list prices: requests, CPU, R2 reads;
egress is free) and already keeps it per caller per day in the `CidxQuota` Durable Object, which is how the daily
allowance works today (`workers/data/src/limits.ts`: 200,000 cells and $0.05 a day without an account, 2,000,000
cells and $1.00 a day with an API key).

The owner's rule (2026-12-02):

| Who | Free serving cost a month | Then |
|---|---:|---|
| Visitor, no account | $0.01 | asked to sign in |
| Free account | $0.10 | asked to subscribe |
| Subscriber, $4.99 a month | $0.10 | beyond it only with usage billing on, charged at 100 times the serving cost |

`functions/_shared/billing-model.ts` holds these numbers and the arithmetic (`standing`, `mayServe`, `priceOfCost`),
with tests in `src/test/billing-model.test.ts`. Both the site and the Functions import it, so what the page says
and what would be enforced cannot drift.

### What that is in cells

Measured on 2026-12-02: the data Worker charged $0.0031 (worst case) for 197,687 cells, a mix of decoded exports
and raw streams (`scripts/cells/retrieval-bench.mjs`; the Worker reports the day's total in its 429 message).
That is about $0.016 per million cells to serve, so:

- $0.01 is about 640,000 cells; $0.10 about 6.4 million;
- at 100 times cost, usage is about $1.57 per million cells.

The cost per cell varies with how the matching cells are spread (a lone cell costs its whole chunk), so the page
says "about" and the amounts above are for telling people what to expect. Whatever is charged must come from the
Worker's meter for the request, never from a cell count.

## What is built

- The home page's "Free to start" section and the search page's download panel state the three steps in cells
  (`src/components/landing/sections.tsx` `Pricing`, `src/pages/Search.tsx` `GetCells`).
- The download panel keeps this browser's month-to-date serving cost (estimated from the cells downloaded) in
  `localStorage` and shows what is left; when the visitor allowance is spent it offers sign-in, and for a
  signed-in visitor the plan. This is a courtesy display, not a control: the server does not check it.
- `PRICING_SHOWN` in `sections.tsx` turns all of the above off. **Set it to `false` before merging to `main`
  unless enforcement ships with it**, so the site never states terms it does not apply.

## What is not built

1. **The monthly ledger.** `CidxQuota` resets daily and knows two tiers (`anon`, `key`). It needs a month-to-date
   cost per subject, and three tiers resolved from D1 (`users`, plus a new `billing` table: plan, usage billing
   on or off, the payment provider's customer and subscription ids, current period end). A refusal should be a
   402 with `next: "sign_in" | "subscribe" | "enable_usage_billing"`, which the download panel already has a
   state for. Durable Object writes are billed per request and per row, far below the cost being metered; a D1
   row per request would cost more than the request (`CLAUDE.md`, "D1 writes cost money").
2. **Who a visitor is.** Today: a salted hash of the address (`identity.ts` `anonSubjectFromIp`; IPv6 collapsed to
   its /64). The owner asked for "IP and any identifying information we can about their browser". What the
   server can add without script: `User-Agent` and `Accept-Language` in the hash, and a first-party cookie that
   carries a random id (so a visitor who changes network keeps one allowance, and two people behind one address
   are told apart once each has a cookie). Canvas or font fingerprinting is not proposed: it is unreliable
   across browser updates, blocked by several browsers, and would have to be disclosed as tracking.
   `/privacy` section 10 must be rewritten before any of this ships: it currently says the only cookie the
   site sets is the one that keeps a signed-in visitor signed in.
3. **Payment.** No provider is connected. The usual shape: a hosted checkout for the $4.99 subscription, a
   webhook that sets the plan in D1, and metered usage reported to the provider once a day from the ledger for
   accounts with usage billing on. This needs the owner's provider account and secret keys in Pages; it cannot
   be set up from the repository.
4. **Terms.** `/terms` says the data is served with no account and no key, and `/data-license` that it is
   served at no cost. The data stays CC0; the
   charge is for serving it. Both pages need that sentence.

## Decisions for the owner

- **Is the $0.01 / $0.10 the serving cost (as built) or the price?** As built it is the cost Cloudflare charges
  us, which is the only reading under which the steps are reachable in the right order: priced at 100 times
  cost, $0.10 would be spent after about 64,000 cells and a 100,000-cell request would hit the paywall at once.
- **Does the allowance renew monthly (as built) or is it once per visitor?**
- **What does $4.99 a month include?** As built: the same $0.10 allowance and the right to turn usage billing
  on. At 100 times cost, $4.99 of usage is about 3.2 million cells, less than the free account's 6.4 million, so
  the subscription cannot simply be "prepaid usage" without lowering the free tier.
- **Is usage billed on the estimate before a request or the actual cost after it?** The Worker has both; actual
  is lower (most reads hit the cache).
- **Which payment provider?**

## Speed, for reference

`scripts/cells/retrieval-bench.mjs` writes `src/generated/retrieval-bench.json`, which the home page reads; re-run
it rather than editing the numbers. The run of 2026-12-03 (one connection, no account, "T cells in human blood"):
an answer in 0.25 s for 1,438,511 matching cells, timed on requests the edge cache had not seen; expression of
five genes across 4,840 cells in 5 s; 44,803 cells streamed the way the Python client reads them in 5.1 s. The
decoded export was last timed on 2026-12-02 (pass `--files N` to time it again): 104,741 cells with every gene in
312 s. It is the slow path (about 335 cells a second, against several thousand for the raw stream) and refuses a
request that would read more than 64 MB, which a sparse cell type reaches well below 10,000 cells; the download
panel halves its request until one is accepted.
