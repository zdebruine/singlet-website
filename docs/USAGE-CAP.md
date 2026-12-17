# The monthly usage cap

No person may cost more than $1.00 of Cloudflare and model spend in a UTC calendar month. People see a percent of their
free use, never an amount of money, rows or bytes. The limits are in `functions/_shared/usage-cap.ts`, the ledger is in
`workers/data/src/ledger.ts`, and the website's side is in `functions/_shared/usage.ts`.

## Who pays

| Caller | Ledger | Monthly limit |
|---|---|---:|
| Signed in: session, API key or connected assistant | `acct:<account>` | $1.00 |
| Signed out, in a browser | `web:<browser id>` | $0.10 |
| No browser and no key (Python, R, curl) | `direct:<address hash>` | $0.10 |
| Everyone signed out on one network address, on top of the two above | `net:<address hash>` | $1.00 |

All keys of an account share its ledger, so more keys do not buy more. A signed-out request is charged to its own ledger
and to the network's, and stops when either is used up. Clearing cookies therefore gives a new tenth at most ten times.
An IPv6 address counts by its /64. Address hashes are salted with the Worker's secret.

The browser id is a random value in the cookie `__Host-singlet_browser` (HttpOnly, Secure, SameSite=Lax), signed with the
shared secret and the month. The site's Functions set it when a page first uses something metered, and it expires with the
month. The data Worker accepts a browser id or an account id only with the internal secret.

## List prices

Read on 2026-12-16. `PRICE` in `workers/data/src/cidx.ts` and the model prices in `functions/_shared/spend.ts` hold the
same numbers. Amounts included in the paid plan are ignored, so the real bill is lower.

| What | Price | Source |
|---|---:|---|
| Worker or Pages Function request | $0.30 per million | [Workers](https://developers.cloudflare.com/workers/platform/pricing/) |
| CPU time | $0.02 per million ms | [Workers](https://developers.cloudflare.com/workers/platform/pricing/) |
| Durable Object request | $0.15 per million | [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| Durable Object row written | $1.00 per million | [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| R2 read (class B) | $0.36 per million | [R2](https://developers.cloudflare.com/r2/pricing/) |
| R2 egress | free | [R2](https://developers.cloudflare.com/r2/pricing/) |
| D1 rows read, written | $0.001, $1.00 per million | [D1](https://developers.cloudflare.com/d1/platform/pricing/) |
| Llama 4 Scout tokens in, out | $0.270, $0.850 per million | [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) |

## What things cost

Measured on 2026-12-16 with this code on a separate test Worker over the live files, except where the table says otherwise.

| Work | Cost | $1.00 buys | $0.10 buys |
|---|---:|---:|---:|
| A file of 10,000 cells, every gene (scaled from 8,000 cells at $0.00043) | $0.0005 | 2,000 files | 200 files |
| The same 10,000 cells as raw chunks (what the Python client streams) | $0.00002 to $0.00005 | 20,000 or more | 2,000 or more |
| A scan of 27.6 million index rows | $0.00009 | 11,000 | 1,100 |
| One MCP call (a flat charge; tools that use the data Worker add its cost) | $0.000025 | 40,000 | needs an account |
| One AI reading (mean of the two recorded this month: 900 tokens in, 50 out) | $0.0003 | 3,300 | 330 |
| One GET of a file not in the edge cache (computed) | $0.0000007 | 1.4 million | 140,000 |
| Loading a whole study of 20 samples at 10 reads each (computed) | $0.00014 | 7,000 studies | 700 studies |

CPU is most of the price of a decoded file: the 8,000-cell test took 21 s of it. A selection scattered over many samples
needs more reads and can cost several times the table's figure. The per-request cap of $0.01 bounds every case.

## How a request is charged

1. The data Worker reserves a small amount before it reads anything, then the worst case of each step once it is planned.
2. A reservation is refused when used plus reserved is at the limit. A request that was let in may finish, so parallel
   requests pass the limit by at most one request's maximum, $0.01.
3. When the last byte is sent, the reservation is replaced by the actual cost: requests, R2 operations, rows and decoded
   values, at rates fitted to the measured CPU, plus the ledger's own calls.

When used plus reserved reaches the limit but used alone does not, the answer is 429 `rate_limited` and asks the caller to
wait for their other requests. A used-up month is 429 `allowance_used`. A reservation that nobody settles within 15
minutes is counted in full. Each ledger erases itself after its month.

The Functions charge their own work through `POST /s1/cidx/_meter` on the data Worker, which answers only with the
internal secret. Nothing here writes to D1. Reading a page and searching with the vocabulary are free for a visitor. The
cell API charges callers from outside the site for a search that the edge cache does not hold.

## Objects read by GET

A ledger call for each GET of `data.singlet.bio/s1/*` would cost more than the GET. One GET in 50 is charged, at 50 times
its cost, after the answer is sent. The charge is right on average. After N requests its standard deviation is about
the square root of 49/N of the total: 22% at 1,000 requests, 2% at 100,000.

A caller over the cap is refused by each Worker instance that has seen a refusal or a sampled charge past the limit, for
ten minutes at a time. An instance that has not learned of it serves about 50 more GETs first, roughly $0.00004. GETs from
Cloudflare's own shared address, which the site's Functions use, are not charged to anyone.

## AI readings

A reading counts toward the same month at its token price. The older limits (the daily counts in `quota.ts` and the
monthly token cap per caller in `spend.ts`) apply only when the ledger cannot be reached. The service-wide ceiling
(`AI_GLOBAL_MONTHLY_CAP_USD`) and the pool for signed-out readings always apply.

## Worst case

- An account: $1.01. A network address, signed out: $1.01.
- Many addresses or many accounts each get their own limit. The rate limits per minute, the AI ceiling and the billing
  alerts are what bound those.
- A refused request still costs about $0.0000004.
- If the ledger is down, requests go ahead with the per-request cap and the rate limits. The meter then shows nothing.
- Browser tools that post straight to `data.singlet.bio` (the workspace) send no cookie there, so they count against the
  network address only, even for someone signed in.

## Changing it

`CIDX_LIMITS` on the data Worker overrides any limit without a code change: `{"monthly": {"browser": 0.05}}` in dollars.
`CIDX_INTERNAL_SECRET` must be the same on the Worker and on Pages. Changing it starts signed-out ledgers again, because
it signs the cookie and salts the address hashes.

Deploy the site first, then the data Worker. A new site works with the old Worker: `GET /api/usage` answers
`percent: null` and the meter hides. An old site with the new Worker would send its index scans without saying who asked.

The sign-in rules (contrasts, cells per download) are in `functions/_shared/product-limits.ts`.
