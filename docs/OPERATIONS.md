# Operations

What exists, where it lives, and what comes next. Written 2026-12-03 for the MVP launch.

## Live pieces

| Thing | Value |
|---|---|
| Site | https://feedguard.pages.dev |
| Repository | https://github.com/bluesy0114-cpu/feedguard (public, `main`) |
| Cloudflare Pages project | `feedguard` — Git integration, build command none, output `public` |
| Cloudflare account | 3cf527b08b02eccb375d5fa7f1239f7b (bluesy0114@gmail.com) |
| D1 database | `feedguard` — id `9efc2961-ccfc-4db8-82f9-bbdc2a67f2a6` (APAC) |
| D1 binding | `DB`, attached to the Pages project (production) |

Push to `main` → Pages builds and deploys in about a minute. No build step, no dependencies.

## Checking the service

```bash
curl -s -X POST https://feedguard.pages.dev/api/scan \
  -H 'content-type: application/json' \
  -d '{"input":"kyliecosmetics.com"}' | head -c 400
```

A healthy answer is `ok:true` with `source`, `counts`, `rows`. 404 on the whole site means the
last deploy failed; open the Pages project → Deployments and roll back to the previous one.

Test feed with one of each finding (price, stock, dead link):
`https://raw.githubusercontent.com/bluesy0114-cpu/feedguard/main/tests/fixtures/store-feed.xml`

## Data

D1 holds two tables (schema in `db/schema.sql`):

- `leads` — email, store, source, created_at. One row per address (upsert on email).
- `scans` — one row per scan: store, products checked, high/medium counts, score.

Read them from the Cloudflare dashboard → Storage & databases → D1 → `feedguard` → Console:

```sql
SELECT email, store, created_at FROM leads ORDER BY created_at DESC;
SELECT date(created_at) AS day, COUNT(*), AVG(score) FROM scans GROUP BY day ORDER BY day DESC;
```

Export before the 90-day scan-log cleanup if the numbers are ever needed for reporting.

## Limits (free tier)

- Workers free: 100k requests/day, 50 subrequests per request, 10ms CPU per request. One scan
  uses at most 11 subrequests (one feed + ten pages), so the subrequest budget allows about
  4,000 scans/day. The tighter limit is CPU: parsing a 250-product feed plus ten large product
  pages measured comfortably inside 10ms in testing, but a scan of very heavy pages could trip
  error 1102. Workers Paid ($5/month) lifts it if that starts happening.
- D1 free: 5M row reads/day, 100k row writes/day, 5GB. A scan writes one log row.
- No cron yet. Daily monitoring arrives with the paid plan.

## Not built yet

1. **Paddle** — account, product ($19/month), checkout link on `/pricing`, webhook to gate
   access. Nothing is charged today; the site says "checkout opens soon".
2. **Email alerts** — needs an email provider (the SEOUL PLUG Resend account can be reused)
   plus a sender domain that passes SPF/DKIM.
3. **Daily scheduler** — Cloudflare Cron + D1 for the watch list, or a GitHub Actions job
   hitting an admin endpoint.
4. **Custom domain** — `feedguard.seoulplug.com` or a new domain; add it in Pages → Custom
   domains, then update `sitemap.xml`, `robots.txt` and the canonical links.
5. **Store onboarding** — today a paid account has nowhere to register its feed. This is the
   first thing the paid plan needs.
6. **Abuse guard** — `/api/scan` has no per-IP limit. One script could use up the day's request
   budget. Fix with a D1 counter keyed by a hashed IP (20 scans/hour) or a Cloudflare Turnstile
   check before the free tool is promoted anywhere.

## Copy that must stay true

The site claims: free scan of 10 products; $19/month for up to 500 products checked daily;
14-day money-back guarantee; Paddle as merchant of record. If any of that changes, the
pricing page, the terms, the refund policy and this file change together.
