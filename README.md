# X-Ray

X-Ray scans one website address and streams a report into the page section by section: the technology the site runs on, how fast it loads, how its security is configured, and which third-party companies it contacts. Every report has a share link.

Work in progress. This README is expanded as milestones are finished.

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
```

Then open http://127.0.0.1:3001/dev/raw, a bare page that starts a scan and shows its raw events.

Integration tests need the compose services and a `xray_test` database:

```
docker exec xray-dev-postgres-1 psql -U xray -d xray -c "create database xray_test"
pnpm test:integration
```

Browser worker smoke check (starts Chromium with its sandbox on, inside the worker image):

```
docker compose -f infra/docker-compose.yml --profile worker run --rm worker
```
