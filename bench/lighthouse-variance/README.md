# Lighthouse variance study

Pre-registered in PLAN.md section 9.2. This file and `sites.txt` are committed before the first
run, so the sites and the decision rule cannot be chosen after seeing the numbers.

## Method

- The 20 sites in `sites.txt`: fast static sites, news, e-commerce and government, 5 of each.
- 5 Lighthouse runs per site with the scanner's Lighthouse worker: default mobile config,
  simulated throttling, a fresh Chrome per run, the production CPU split reproduced with a
  Docker `cpuset`.
- At most 1 run per site per minute.
- Per site and per metric (performance score, LCP, TBT, CLS, FCP, Speed Index): median, min,
  max and interquartile range. Raw results go to `results/lighthouse-variance/<date>/`, the
  summary table to `docs/benchmark.md`. The hardware and Docker limits are stated with them.

## Decision rule

If the performance score range (max minus min) exceeds 10 points on more than 25% of the sites
that completed all 5 runs, scans use 3 runs and report the median plus the min to max range.

Otherwise scans use 1 run, and the report states the typical spread measured here ("lab scores
on this server typically vary by about N points between runs"), where N is the median of the
per site score ranges.

A site counts only if all 5 runs finished. Sites that fail or block the scanner are listed with
the reason and left out of the 25% count. The outcome is recorded in `docs/DECISIONS.md` and
the README.
