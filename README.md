# FeedGuard

Product feed monitoring for Shopify and ecommerce merchants.

A merchant pastes a store domain or a product feed URL, and FeedGuard compares up to ten
products with their live landing pages — price, currency, availability and link status — and
reports the differences that get items disapproved in Google Merchant Center.

- Live: https://feedguard.pages.dev
- Free scan: 10 products per request, no account
- Paid plan: $19/month, up to 500 products checked daily (awaiting Paddle onboarding)

## How it is built

Cloudflare Pages with Pages Functions, static HTML/CSS/JS, no client framework, no runtime
dependencies.

```
public/           static site (index, pricing, terms, privacy, refund)
functions/
  api/scan.js     POST /api/scan   { input: "store.com" | "https://store.com/feed.xml" }
  api/lead.js     POST /api/lead   { email, store, source }
  _lib/feed.js    feed parsing: Shopify products.json, Google Shopping XML, CSV/TSV
  _lib/page.js    landing-page facts: JSON-LD Product, Open Graph, microdata
  _lib/scan.js    sampling, fetching, comparison, scoring
db/schema.sql     D1: leads, scans
scripts/          local CLI and dev server
tests/            node:test suite for the scan engine
```

### What a scan does

1. Resolve the input: a feed URL (`.xml`, `.csv`, `.tsv`) is parsed directly; a bare domain is
   read through Shopify's public `/products.json` (`?limit=250`).
2. Sample up to 10 products spread evenly across the catalogue.
3. Fetch each product page (4 at a time, 9s timeout) and read the price, currency and
   availability from JSON-LD `Product` markup, falling back to Open Graph and microdata.
4. Compare: price (with a 1-cent tolerance), currency, availability, and the HTTP status of
   the landing page.
5. Score: the share of sampled products with no high or medium finding.

A scan costs 11 subrequests at most (one feed plus ten pages), which stays inside the
Cloudflare Workers free tier (50 subrequests per request, 100k requests per day). CPU per
request is a few milliseconds; the time goes to network waits.

### Notes on the checks

- Only the landing-page price is compared — the price a shopper sees and Google's crawler
  reads. If a store hides all price markup, the product is reported as "not verified" rather
  than clean.
- Products whose landing-page title has nothing to do with the feed are not flagged; theme
  titles drop variant suffixes and produce false alarms.
- Product pages that block automated requests are reported as unreadable, not as errors.

## Local development

```bash
node scripts/dev-server.mjs 8788      # http://localhost:8788
node scripts/scan.mjs allbirds.com    # one scan, JSON to stdout
node --test tests/scan.test.mjs       # 13 tests
```

The dev server runs the real Pages Functions with no D1 binding, so `/api/lead` answers 503
locally; `/api/scan` works fully.

## Deploy

Cloudflare Pages, connected to this repository (`main`). Build command: none. Build output:
`public`. Functions are picked up from `functions/` automatically. D1 binding: `DB` →
`feedguard` (schema in `db/schema.sql`).

Any push to `main` builds and deploys.
