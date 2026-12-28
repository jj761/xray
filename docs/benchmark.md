# Benchmarks

## Detection benchmark

The detection engine is scored against hand labeled snapshots of real sites. Everything needed
to rerun it is in the repository: the site list (`bench/detect/sites.csv`), the captured
snapshots (`bench/detect/fixtures/`), the labels (`bench/detect/labels/`), the labeling guide
(`bench/detect/LABELING.md`) and the scorer.

```
pnpm bench:detect                  # dev split
pnpm bench:detect -- --split test  # test split
```

Results are written to `results/detect/<date>/<split>.json` and `.md`.

### Sites

143 sites were listed, chosen to cover Indian and global sites of different kinds (stores,
news, SaaS, government, education, developer docs, small business). They were split once, with
a fixed seed, into a dev split (60%) and a test split (40%). Rules are tuned on dev only.

Each site was captured once by the scanner itself (the same browser recording as a live scan),
from one machine, with 25 s per site and a second pass at 45 s for sites that timed out or
failed to connect.

| Capture result                                     | Sites |
| -------------------------------------------------- | ----: |
| ok, labeled and scored                             |   103 |
| blocked by the site (bot challenge or denial page) |    15 |
| HTTP error document (4xx or 5xx)                   |    13 |
| failed (timeout, unsafe target, connection)        |    12 |

Of the 103 usable sites, 64 are in dev and 39 in test.

### Fixture cleaning

Fixtures are public, so `bench/detect/clean.ts` runs on every one before it is written:

- Headers that echo the client (address, location) are dropped, and IP literals are replaced.
- Values that name the edge location serving the capture are reduced: the colo suffix of
  `cf-ray`, Fastly and CloudFront POP names, location entries of `server-timing`, and the
  local Google country domain that ad scripts redirect to.
- Descriptive meta tags (description, keywords, og, twitter) are dropped and image and video
  file names cut from URLs. No rule reads them, and they would put the sites' own text in the
  repository.
- 4xx and 5xx documents, recognized bot challenges and empty 200 pages are excluded.
- DNS keeps only MX, NS, CNAME and the SPF record, as in live scans.

### Labels

One person labeled every site from the raw evidence (headers, cookie names, script and request
URLs, globals, selectors, meta, DNS), following `bench/detect/LABELING.md`. A label needs
evidence that is in the snapshot; anything doubtful goes under `unsure`, which is not scored.
The vocabulary has 335 technologies.

### Results

| Run                             |  Sites |  Labels |      TP |     FP |     FN | Precision |    Recall |        F1 |
| ------------------------------- | -----: | ------: | ------: | -----: | -----: | --------: | --------: | --------: |
| Dev, first pass on unseen sites |     22 |     266 |     209 |      8 |     57 |     96.3% |     78.6% |     86.9% |
| Dev, after tuning               |     64 |     777 |     777 |      0 |      0 |    100.0% |    100.0% |    100.0% |
| **Test**                        | **39** | **500** | **429** | **16** | **71** | **96.4%** | **85.8%** | **90.8%** |

Micro averages over all labels. On test the macro average over 211 technologies is 94.6%
precision and 73.5% recall: rare technologies are missed more often than common ones.

**The test row is the number to quote.** The dev numbers are not an estimate of accuracy:

- _After tuning_ is fitted. Every dev error was looked at and fixed, in the rule or in the
  label, so 100% only says that the rules agree with the dev labels.
- _First pass_ comes from the 22 dev sites captured last. They were labeled before any rule
  ran on them, then scored once before tuning (15 sites, then 7 more). It is closer to an
  honest number than the tuned one, but small.

Test was scored once, at the end of M4. No rule or label was changed after looking at it.

### Label corrections after the blind first pass

Of the 8 first-pass false positives, 7 were labels the labeler had missed and 1 a rule matching
something the conventions exclude:

| Site      | Change                          | Evidence                                         |
| --------- | ------------------------------- | ------------------------------------------------ |
| microsoft | added aspnet                    | `.AspNetCore` sign-in cookie                     |
| nike      | added adobe-experience-platform | Adobe Web SDK identity cookie                    |
| nike      | added webpack                   | `webpack-<hash>.js` runtime chunk                |
| nike      | added akamai-bot-manager        | `ak_bmsc` and `bm_sv` cookies                    |
| nike      | bootstrap moved to unsure       | loads only inside the Salesforce chat frame      |
| allbirds  | added google-fonts              | Google Fonts stylesheet and font files           |
| allbirds  | added swiper                    | the store's own `swiper.js` and `.swiper` markup |
| groww     | added google-workspace          | MX `smtp.google.com`                             |

On the miss side, one label (coursera, amazon-s3) moved to unsure: its S3 URLs only appear as
arguments to an image proxy. Rule fixes during tuning narrowed Criteo to its own tags
(the hits came from its ID module, which the conventions exclude), widened the SpeedCurve file
pattern, and added the AWS load balancer target group cookie.

### Errors on test

- 55 of the 71 misses are technologies with no rule. Their vocabulary entries were added while
  labeling test sites, and writing rules for them would have used test evidence.
- 16 misses have a rule that did not match, for example a newer Microsoft 365 MX host form,
  The Trade Desk's conversion script, and ASP.NET seen only through `.axd` script handlers.
- The 16 false positives include matches the labeling conventions exclude (PubMatic's sync and
  signal script, a Font Awesome stylesheet bundled inside a WordPress plugin) and some that look like
  labeling misses or vocabulary overlaps (`spotify-pixel` against `podsights` on one site).
  They are left as they are, so the number stays honest. They will be fixed with the next rules
  release, which then needs a fresh test set or a clearly marked rescore.

### Limits

- One labeler wrote the labels and the rules. The owner spot check of 20 random sites, recorded
  in `LABELING.md`, is the only independent check so far.
- One capture per site, from one location, on one day. Pages vary by visit (ad stacks, A/B
  tests, consent prompts), so a rerun gives somewhat different snapshots.
- 103 sites is small. A single site can move a per category score by many points.
- The engine sees only what the snapshot keeps: JS globals and selectors outside the probe
  lists in `bench/detect/probes.ts` cannot be detected.

### Regression check

`bench/detect/baseline.json` records the dev score. `bench/detect/baseline.test.ts` runs in
`pnpm check` and fails when a change lowers dev precision or recall or adds a false positive
or negative. The test split is never scored by `pnpm check`.

## Lighthouse variance study

How much does the Lighthouse performance score move between runs of the same page on this
scanner? The answer decides whether a scan uses 1 or 3 Lighthouse runs. The sites, the method
and the decision rule were committed and pushed before the first run (`bench/lighthouse-variance/`,
commit d9c2622).

```
pnpm bench:lighthouse           # runs the study in the worker image on the Lighthouse cores
pnpm bench:lighthouse:summary   # tables and decision from runs.jsonl
```

Rule: if the score range (max minus min over 5 runs) is above 10 points on more than 25% of the
sites that finished all 5 runs, scans use 3 runs and show the median with the range; otherwise 1
run. Raw runs are in `results/lighthouse-variance/2026-12-14/` (`runs.jsonl`, one record per run
with the score, lab metrics and failure reason; `environment.json`).

### Results (2026-12-14)

20 sites, 5 rounds, 100 runs between 05:51 and 06:27 UTC, at least a minute between two runs
of the same site. Default mobile config with simulated throttling, a fresh Chrome per run,
Lighthouse pinned to 2 CPU cores as in production.

Lighthouse 13.8.0, Google Chrome for Testing 159.0.8154.6, CPU set 2-3 of 12th Gen Intel(R) Core(TM) i7-1255U, 11 GB visible to the container. Times in seconds; each cell is median (min to max, IQR) over the finished runs.

| Site                        | Runs | Score                  | Score range | FCP                       | LCP                          | TBT                          | CLS                               | Speed Index                  |
| --------------------------- | ---- | ---------------------- | ----------- | ------------------------- | ---------------------------- | ---------------------------- | --------------------------------- | ---------------------------- |
| python.org                  | 5    | 78 (68 to 83, IQR 9)   | 15          | 2.2 (2.0 to 2.2, IQR 0.1) | 4.1 (3.9 to 4.3, IQR 0.2)    | 0.3 (0.2 to 0.6, IQR 0.2)    | 0.000 (0.000 to 0.000, IQR 0.000) | 2.2 (2.0 to 2.4, IQR 0.1)    |
| go.dev                      | 5    | 69 (56 to 78, IQR 15)  | 22          | 2.1 (2.0 to 3.0, IQR 0.1) | 3.0 (2.7 to 3.9, IQR 0.2)    | 1.2 (0.6 to 3.2, IQR 0.6)    | 0.000 (0.000 to 0.000, IQR 0.000) | 2.8 (2.7 to 4.8, IQR 0.4)    |
| rust-lang.org               | 5    | 99 (95 to 99, IQR 1)   | 4           | 1.7 (1.7 to 1.8, IQR 0.0) | 1.7 (1.7 to 1.8, IQR 0.0)    | 0.1 (0.0 to 0.2, IQR 0.1)    | 0.000 (0.000 to 0.001, IQR 0.000) | 1.7 (1.7 to 2.0, IQR 0.0)    |
| svelte.dev                  | 5    | 93 (45 to 100, IQR 27) | 55          | 1.1 (1.1 to 1.4, IQR 0.1) | 1.1 (1.1 to 4.5, IQR 0.1)    | 0.3 (0.1 to 9.8, IQR 1.9)    | 0.000 (0.000 to 0.000, IQR 0.000) | 1.8 (1.3 to 10.5, IQR 1.8)   |
| plausible.io                | 5    | 97 (80 to 100, IQR 5)  | 20          | 1.1 (1.1 to 1.4, IQR 0.2) | 1.2 (1.1 to 1.6, IQR 0.3)    | 0.2 (0.0 to 0.8, IQR 0.2)    | 0.000 (0.000 to 0.000, IQR 0.000) | 1.1 (1.1 to 1.5, IQR 0.2)    |
| bbc.com                     | 5    | 38 (36 to 42, IQR 3)   | 6           | 1.5 (1.4 to 1.7, IQR 0.1) | 6.1 (5.1 to 7.0, IQR 1.1)    | 19.2 (8.9 to 21.5, IQR 2.9)  | 0.049 (0.049 to 0.049, IQR 0.000) | 10.9 (8.2 to 12.0, IQR 0.8)  |
| theguardian.com             | 5    | 60 (56 to 66, IQR 6)   | 10          | 1.7 (1.6 to 2.4, IQR 0.4) | 3.2 (3.1 to 3.8, IQR 0.3)    | 2.0 (1.5 to 3.1, IQR 1.2)    | 0.015 (0.003 to 0.015, IQR 0.013) | 4.5 (3.5 to 5.2, IQR 1.0)    |
| thehindu.com                | 5    | 58 (53 to 58, IQR 0)   | 5           | 1.3 (1.3 to 1.3, IQR 0.0) | 2.7 (2.5 to 3.3, IQR 0.1)    | 14.9 (9.6 to 24.1, IQR 6.4)  | 0.011 (0.000 to 0.011, IQR 0.000) | 9.3 (8.0 to 9.9, IQR 1.3)    |
| livemint.com                | 0    | n/a                    | not counted | n/a                       | n/a                          | n/a                          | n/a                               | n/a                          |
| timesofindia.indiatimes.com | 3    | 56 (54 to 57, IQR 2)   | not counted | 1.6 (1.6 to 1.7, IQR 0.1) | 2.8 (2.6 to 3.0, IQR 0.2)    | 21.0 (15.7 to 23.4, IQR 3.9) | 0.012 (0.012 to 0.012, IQR 0.000) | 11.9 (11.1 to 14.6, IQR 1.8) |
| allbirds.com                | 5    | 35 (34 to 35, IQR 0)   | 1           | 1.6 (1.5 to 1.6, IQR 0.0) | 10.8 (9.3 to 11.7, IQR 1.7)  | 11.9 (6.2 to 21.1, IQR 6.4)  | 0.005 (0.005 to 0.005, IQR 0.000) | 12.4 (11.0 to 17.5, IQR 2.2) |
| ikea.com                    | 5    | 70 (60 to 79, IQR 5)   | 19          | 1.3 (1.3 to 1.4, IQR 0.1) | 4.7 (4.4 to 4.9, IQR 0.3)    | 0.5 (0.2 to 1.0, IQR 0.1)    | 0.000 (0.000 to 0.000, IQR 0.000) | 2.6 (2.2 to 3.3, IQR 0.5)    |
| flipkart.com                | 5    | 44 (28 to 58, IQR 26)  | 30          | 2.2 (1.9 to 6.7, IQR 4.6) | 4.6 (2.8 to 7.8, IQR 4.6)    | 4.5 (3.2 to 11.4, IQR 1.6)   | 0.000 (0.000 to 0.000, IQR 0.000) | 8.0 (6.7 to 9.4, IQR 0.9)    |
| lenskart.com                | 5    | 34 (32 to 43, IQR 1)   | 11          | 1.5 (1.5 to 2.3, IQR 0.1) | 28.6 (27.9 to 35.0, IQR 0.8) | 13.7 (1.1 to 17.3, IQR 6.8)  | 0.051 (0.000 to 0.051, IQR 0.000) | 13.8 (9.3 to 14.4, IQR 3.2)  |
| gymshark.com                | 0    | n/a                    | not counted | n/a                       | n/a                          | n/a                          | n/a                               | n/a                          |
| gov.uk                      | 5    | 75 (71 to 100, IQR 14) | 29          | 0.8 (0.8 to 0.9, IQR 0.1) | 1.8 (1.8 to 1.8, IQR 0.0)    | 0.2 (0.1 to 0.4, IQR 0.1)    | 0.565 (0.000 to 0.565, IQR 0.565) | 1.1 (1.0 to 1.7, IQR 0.1)    |
| usa.gov                     | 5    | 76 (63 to 79, IQR 9)   | 16          | 1.9 (1.6 to 3.1, IQR 0.2) | 2.2 (1.7 to 3.1, IQR 0.3)    | 0.9 (0.7 to 3.1, IQR 0.3)    | 0.000 (0.000 to 0.029, IQR 0.000) | 3.1 (2.9 to 4.0, IQR 0.3)    |
| canada.ca                   | 4    | 49 (35 to 61, IQR 7)   | not counted | 5.1 (4.4 to 5.7, IQR 1.2) | 5.8 (4.5 to 8.7, IQR 1.2)    | 0.5 (0.0 to 1.2, IQR 0.6)    | 0.002 (0.000 to 0.004, IQR 0.004) | 11.1 (9.7 to 13.6, IQR 1.4)  |
| incometax.gov.in            | 4    | 41 (36 to 65, IQR 12)  | not counted | 3.9 (3.7 to 4.2, IQR 0.2) | 7.0 (5.0 to 11.0, IQR 3.9)   | 1.3 (0.2 to 1.7, IQR 0.5)    | 0.000 (0.000 to 0.000, IQR 0.000) | 5.7 (5.4 to 6.2, IQR 0.4)    |
| who.int                     | 5    | 28 (27 to 29, IQR 0)   | 2           | 5.0 (5.0 to 5.1, IQR 0.0) | 10.8 (10.5 to 11.9, IQR 0.4) | 6.6 (4.7 to 6.8, IQR 2.0)    | 0.015 (0.013 to 0.015, IQR 0.000) | 8.5 (7.1 to 10.0, IQR 0.5)   |

Failed runs:

- livemint.com: timeout: Lighthouse ran past 45000 ms; page_failed: CHROME_INTERSTITIAL_ERROR
- timesofindia.indiatimes.com: timeout: Lighthouse ran past 45000 ms
- gymshark.com: timeout: Lighthouse ran past 45000 ms
- canada.ca: page_failed: CHROME_INTERSTITIAL_ERROR
- incometax.gov.in: page_failed: CHROME_INTERSTITIAL_ERROR

Sites counted (all 5 runs finished): 15. Score range above 10 points: 9 (60%: python.org, go.dev, svelte.dev, plausible.io, ikea.com, flipkart.com, lenskart.com, gov.uk, usa.gov). Limit: 25%.

Decision: scans use 3 Lighthouse runs and report the median with the min to max range.

**Outcome: 3 runs per scan.** 9 of the 15 counted sites moved by more than 10 points, far above
the 25% limit. Some ranges are large because of one outlying run (svelte.dev 45 to 100, gov.uk
71 to 100), which is the case a single run would report unluckily. A scan shows the median and
the range, and when the range crosses a grade boundary the explanation names both grades.

Cost: a run took 17.9 s at the median (15.5 s for runs that finished), so a 3 run job takes
about a minute and one Lighthouse worker handles about one scan per minute. A run that fails
ends the job early, so a page that cannot be measured costs one run, not three.

### Limits

- The study ran on a development laptop (Docker on WSL2, CPU set 2 and 3 of an i7-1255U), not
  on the production server. It is rerun on the server at deploy (M9).
- Three pages never finished within the 45 s limit on 2 cores (livemint, gymshark, and three of
  five runs of timesofindia). Their reports will say Lighthouse did not finish in time.
- Four runs ended on a Chrome error page (`CHROME_INTERSTITIAL_ERROR`, canada.ca, incometax.gov.in
  and livemint, all in the last two rounds). The study did not record the egress proxy's
  decisions, so whether the proxy refused something or the network failed is unknown. The
  study runner should record proxy counts next time.
- 20 sites and one day; a different mix of sites would give a different share, but the margin
  (60% against 25%) is wide.

## Load test

How many scans can one server run, what happens past that, and does anything leak over time?
The test runs the real pipeline (API, scan worker, Lighthouse worker, Redis, Postgres) against a
farm of seven synthetic sites on a private Docker network, never against real sites
(`bench/load/`, PLAN.md section 13). Every forced request starts a new scan.

**These are laptop numbers.** 12th Gen Intel Core i7-1255U, 16 GB RAM, Docker Desktop on WSL2,
with the production limits reproduced in Docker: scan worker on CPU set 0 and 1 with 3 GB,
Lighthouse worker on CPU set 2 and 3 with 2 GB, API 0.5 CPU and 512 MB. The test is rerun on the
server at deploy (M9). Raw data, commands and host load are in `results/load/2026-12-16/`.

Farm sites: `light` (10 requests), `heavy` (about 2 MB in 120 requests), `slow` (every response
waits 0.5 to 2 s), `hang` (one request never completes), `huge` (asks for 800 resources),
`crash` (allocates memory until the tab dies), `redirects` (a 5 hop chain).

### Throughput (ramp)

1, 2, 4, 8, 12 and 20 clients, 3 minutes each. A client submits a scan of a random farm site,
reads its event stream to the end and starts the next; a refused client waits for Retry-After
(at most 30 s).

- **3.4 scans per minute**: 74 scans finished in the 22 minutes of the run, by the server's own
  record (Postgres `finished_at`). Single minutes ranged from 1 to 7, depending on the sites drawn.
- **The limit is Lighthouse.** It runs 3 times per scan, one scan at a time, on its 2 cores. Adding
  clients beyond 4 did not add throughput; it added waiting.
- **First refusal at 7 clients** (`503 busy`, 559 s into the run): admission control refused new
  scans once the wait for Lighthouse would have passed its limit. No scan failed at any level.
- 7 event streams were dropped by the test client at its own 180 s wait at 20 clients; those scans
  finished on the server and are in the 74.

| Duration (final ramp, 65 scans read to the end) | p50    | p95     |
| ----------------------------------------------- | ------ | ------- |
| Submit to last event, as the client saw it      | 55.1 s | 141.1 s |
| Scan on the server (start to done)              | 25.1 s | 61.3 s  |
| Waiting in the queue                            | 25.0 s | 105.7 s |
| Recording pass (desktop and phone)              | 2.6 s  | 25.0 s  |
| Lighthouse (3 runs, including its own queue)    | 29.1 s | 61.8 s  |

Stage times come from the event stream ids, which are server timestamps.

### Backpressure (burst)

101 scan requests in 5 seconds: 8 accepted, 93 answered `503 busy` with Retry-After. The queue
was read from `/metrics` 151 times during the burst and never held more than 6 scans (the limit
is 20; the Lighthouse admission check refuses first). The slowest answer took 33 ms. No service
restarted.

### Leaks (soak)

31.5 minutes at 2.4 scans per minute (70% of the measured 3.4), with `hang`, `crash` and `huge`
at 10% each: 73 requests, 70 scans finished, 3 refused as busy during a Lighthouse backlog,
0 failed. Sampled every 10 s:

| Measure                             | Mean, first 5 min | Mean, last 5 min | Max       |
| ----------------------------------- | ----------------- | ---------------- | --------- |
| Scan worker container memory        | 464 MiB           | 433 MiB          | 1,359 MiB |
| Scan worker process RSS             | 356 MiB           | 341 MiB          | 435 MiB   |
| Chrome processes in the scan worker | 6.3               | 5.9              | 8         |
| Lighthouse worker container memory  | 1,475 MiB         | 1,419 MiB        | 1,729 MiB |
| API container memory                | 172 MiB           | 173 MiB          | 174 MiB   |

The watchdog's orphan counter stayed at 0 and no container restarted or was killed for memory.

### Found and fixed

A page that allocates memory in a loop (`crash`) took the scan worker container to its 3 GB
limit and held it there for minutes, squeezing the worker process (its RSS fell from about 130
to 65 MB as the kernel reclaimed it) and the other scan in the same browser. Chrome ignored
V8's `--max-old-space-size` for the page (checked: 4.5 GB with the flag set). The browser pool
now kills any renderer process above 1 GiB, checked every second; that scan fails with "The page
asked for more than the scanner allows per scan" and the browser stays in service. The
numbers below were measured with that one second check. It now runs every 250 ms: on a faster
CI runner the page grew by almost 1 GB between two checks (browser peak 1.86 GiB in the
regression test), so the check was made four times as frequent.

| Crash site scanned alone | Scan worker container peak |
| ------------------------ | -------------------------- |
| Before                   | 2,999 MiB (limit 3,072)    |
| After                    | 827 MiB                    |

In the final ramp the scan worker's peak was 766 MiB, against 3,071 MiB in the ramp before the
fix. Regression test: `apps/worker/test/pool.browser.test.ts`.

### Memory limits

Peaks across the final ramp and the soak, against the PLAN.md section 15.2 limits, which stay:

| Service           | Limit  | Peak      |
| ----------------- | ------ | --------- |
| Scan worker       | 3 GB   | 1,359 MiB |
| Lighthouse worker | 2 GB   | 1,729 MiB |
| API               | 512 MB | 174 MiB   |
| Redis             | 256 MB | 19 MiB    |
| Postgres          | 1 GB   | 47 MiB    |

### Limits of this test

- A laptop, not the server; other programs were running (host CPU load 50% before the soak).
- The farm is one nginx on the same machine, so there is no real network latency.
- The Lighthouse worker's peak (1,729 MiB of 2 GB) leaves the least headroom; it is the first
  limit to watch on the server.
