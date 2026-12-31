# Openhood

Openhood scans one website address and streams a report into the page section by section: the technology the site runs on, how fast it loads, how its security is configured, and which third-party companies it contacts. Every report has a share link.

Work in progress. This README is expanded as milestones are finished.

## What a report shows

- **Privacy**: the third-party companies the page contacts before any interaction, and where their servers are.
- **Security**: HTTPS, security headers, cookies and mixed content.
- **Speed**: the Lighthouse result and every request in load order.
- **Tech stack**: the technologies found, each with the signals behind it.
- **Overview**: hosting, redirects, page size, and desktop and phone screenshots.

Privacy, Security and Speed get a grade from A to F. `docs/scoring.md` explains how.

## Development

Prerequisites: Node 24, pnpm 10, Docker Desktop.

```
pnpm install
docker compose -f infra/docker-compose.yml up -d
pnpm check
```

Run the API and a worker (settings and defaults are in `.env.example`):

```
pnpm dev:api
pnpm dev:worker
pnpm dev:lighthouse
```

Then open http://127.0.0.1:3001/dev/raw, a bare page that starts a scan and shows its raw events.

The Lighthouse worker runs one Lighthouse job at a time; scans wait for it and show the Speed
section last.

Run the site (Vite on port 5173, with `/api` sent to the API on port 3001):

```
pnpm dev:web
```

`/r/sample` shows a built-in sample report, so the report screen can be worked on without the
API. Browser tests of the site (keyboard use, axe checks in light and dark mode, timeline labels
at several widths, failure states) run against the production build with the API stubbed:

```
pnpm test:e2e
```

Set `VITE_CONTACT_EMAIL` at build time to show the address site owners write to for an opt out.

Integration tests need the compose services and a `openhood_test` database:

```
docker exec openhood-dev-postgres-1 psql -U openhood -d openhood -c "create database openhood_test"
pnpm test:integration
```

Browser worker smoke check (starts Chromium with its sandbox on, inside the worker image):

```
docker compose -f infra/docker-compose.yml --profile worker run --rm worker
```

## Speed measurements

Each scan runs Lighthouse 3 times and shows the median score with the range. A study of 20 sites
found that a single run's score moved by more than 10 points on 60% of them
(`docs/benchmark.md`). Three runs take about a minute, so one Lighthouse worker handles about
one scan per minute; when the wait for Lighthouse would pass 90 seconds the site answers
"busy" and says when to retry.

## Data sources

- IP geolocation by [DB-IP](https://db-ip.com) (IP to ASN Lite and IP to City Lite, CC BY 4.0).
  The databases are not in the repository: `pnpm geo:download` fetches them into
  `packages/geo/data/dbip/`.
- Third-party companies and categories from
  [third-party-web](https://github.com/patrickhulce/third-party-web) (MIT).
- CDN address ranges published by Cloudflare, Fastly and Amazon CloudFront, in
  `packages/geo/data/cdn-ranges/` with the source and fetch date in each file
  (`pnpm geo:refresh`).

Locations are approximate (city level, often wrong by hundreds of kilometers) and are never shown
for an address that belongs to a CDN, because that is the location of the CDN edge, not of the
server. An address that is not on the CDN lists may still be anycast.
