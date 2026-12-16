# Load test, 2026-12-16 (laptop numbers)

Hardware: 12th Gen Intel Core i7-1255U (10 cores, 12 threads), 16 GB RAM, Windows 11 with Docker
Desktop on WSL2 (11 CPUs and 10.7 GB visible to Docker). Limits from PLAN.md section 15.2: scan
worker on CPU set 0 and 1 with 3 GB, Lighthouse worker on CPU set 2 and 3 with 2 GB, API 0.5 CPU
and 512 MB. These are not production server numbers.

Host CPU load just before a run (Windows LoadPercentage): ramp 4%, soak 50% (other programs on
the laptop; the containers' CPU sets were not shared with them by Docker, but the host was).

Commands (from the repository root):

```sh
docker compose -f infra/docker-compose.yml up -d --wait redis postgres s3
docker compose -f infra/docker-compose.yml --profile load up -d --build farm load-api load-worker load-lighthouse
pnpm exec tsx bench/load/sample.ts results/load/2026-12-16/<run>-samples.csv <seconds>
docker compose -f infra/docker-compose.yml --profile load run --rm -e OUT_DIR=/results/2026-12-16 k6 run --quiet --out csv=/results/2026-12-16/burst.csv /scripts/burst.js
docker compose -f infra/docker-compose.yml --profile load run --rm -e OUT_DIR=/results/2026-12-16 k6 run --quiet --out csv=/results/2026-12-16/ramp.csv /scripts/ramp.js
docker compose -f infra/docker-compose.yml --profile load run --rm -e OUT_DIR=/results/2026-12-16 -e SOAK_RATE=2.4 k6 run --quiet --out csv=/results/2026-12-16/soak.csv /scripts/soak.js
pnpm exec tsx bench/load/analyze.ts results/load/2026-12-16/<run>.csv [results/load/2026-12-16/<run>-samples.csv]
```

Files:

- `burst*`, `ramp*`, `soak*`: the final runs (k6 CSV, k6 summary, sampler CSV, analysis).
- `ramp-server-finished.txt`: scans finished per minute during the final ramp, from Postgres
  (`select date_trunc('minute', finished_at), status, count(*) from scans ...`).
- `crash-before-mem.txt`, `crash-after-mem.txt`: worker container memory while scanning the
  crash site alone, before and after the renderer memory guard.
- `first-ramp-no-backoff/`: the first ramp, where refused clients asked again at once (51,575
  refusals). Kept for the record; its CSV is gzipped.
- `ramp-before-memory-guard/`: the second ramp, which found the memory problem.
