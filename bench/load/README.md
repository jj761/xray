# Load test

The load test from PLAN.md section 13, run against a farm of synthetic sites on a private Docker
network. It never touches a real site.

- `farm/`: nginx and njs serving seven sites: `light` (10 requests), `heavy` (about 2 MB in 120
  requests), `slow` (every response waits 0.5 to 2 s), `hang` (one request never completes),
  `huge` (asks for 800 resources), `crash` (allocates memory until the tab dies) and `redirects`
  (a 5 hop chain).
- `ramp.js`, `burst.js`, `soak.js`: the k6 scenarios. `lib.js` submits forced scans and reads each
  scan's event stream to the end; stage durations come from the stream ids, which are server
  timestamps.
- `sample.ts`: container memory and CPU, worker RSS, Chrome process counts, queue length and the
  watchdog's orphan counter, every 10 s.
- `analyze.ts`: turns the k6 CSV and the samples into the tables in `docs/benchmark.md`.

The services run under the `load` compose profile with the production limits from PLAN.md
section 15.2. The bench policy (`OPENHOOD_BENCH_POLICY`) makes the farm network count as public on
port 80 only; production refuses to start with it.

```sh
docker compose -f infra/docker-compose.yml --profile load up -d --build farm load-api load-worker load-lighthouse
docker compose -f infra/docker-compose.yml --profile load run --rm -e OUT_DIR=/results/<date> k6 run --out csv=/results/<date>/ramp.csv /scripts/ramp.js
pnpm exec tsx bench/load/analyze.ts results/load/<date>/ramp.csv
```

Results from a laptop are labelled as laptop numbers, with the hardware stated.
