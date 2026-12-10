# Pool memory soak, 2026-12-10

Command (from the repository root, Docker Desktop on Windows 11, WSL2):

    pnpm test:browser:soak

which runs `docker compose -f infra/docker-compose.yml --profile test run --rm --build -e XRAY_SOAK=1 worker-test`. Without XRAY_SOAK the soak is skipped, so the
normal browser suite stays short.

Test: `apps/worker/test/soak.browser.test.ts > pool memory soak`. 50 recordings (desktop load and
phone screenshot each) of a local page with 20 scripts, 20 stylesheets and 20 images, on one
browser with the recycle limit at 50. Tree RSS is the summed resident memory of the Chrome
process tree after each scan.

Result (soak.json, soak.csv): 50 of 50 scans ok, one browser launch, average tree RSS 340.9 MB
over the first 10 scans and 348.2 MB over the last 10, peak 350.3 MB, median scan 1627 ms. After
the 50th scan the browser was retired and none of its processes were left.
