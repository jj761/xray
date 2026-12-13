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
