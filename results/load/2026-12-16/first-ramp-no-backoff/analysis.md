Run length: 1074 s, 51627 scan requests with an outcome.

| Outcome | Count |
| --- | --- |
| refused:busy | 51575 |
| done | 52 |

| Duration | Count | p50 | p95 | max |
| --- | --- | --- | --- | --- |
| End to end (client) | 52 | 82.8 s | 160.9 s | 174.1 s |
| Scan (server, done only) | 52 | 27.4 s | 73.7 s | 82.2 s |
| Stage queued | 52 | 51.1 s | 106.6 s | 144.2 s |
| Stage intake | 52 | 0.0 s | 0.3 s | 0.9 s |
| Stage quick | 52 | 0.0 s | 0.0 s | 0.1 s |
| Stage recording | 52 | 9.7 s | 27.2 s | 27.4 s |
| Stage lighthouse | 34 | 32.4 s | 68.4 s | 71.8 s |

| Clients | Time at level | Done | Failed | Refused | Done per minute | End to end p50 | p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 272 s | 8 | 0 | 0 | 1.8 | 26.5 s | 114.3 s |
| 2 | 77 s | 7 | 0 | 0 | 5.5 | 25.1 s | 156.9 s |
| 3 | 68 s | 3 | 0 | 0 | 2.6 | 27.6 s | 107.8 s |
| 4 | 87 s | 6 | 0 | 0 | 4.1 | 64.3 s | 174.1 s |
| 5 | 75 s | 4 | 0 | 42 | 3.2 | 59.4 s | 159.2 s |
| 6 | 74 s | 3 | 0 | 2009 | 2.4 | 81.4 s | 93.1 s |
| 7 | 60 s | 2 | 0 | 6997 | 2.0 | 92.7 s | 107.6 s |
| 8 | 30 s | 2 | 0 | 3078 | 4.0 | 128.8 s | 135.3 s |
| 9 | 30 s | 3 | 0 | 2946 | 6.0 | 120.5 s | 125.9 s |
| 10 | 30 s | 1 | 0 | 3843 | 2.0 | 82.8 s | 82.8 s |
| 11 | 30 s | 2 | 0 | 3470 | 4.0 | 72.7 s | 100.9 s |
| 12 | 30 s | 2 | 0 | 3128 | 4.0 | 101.8 s | 106.3 s |
| 13 | 30 s | 1 | 0 | 3120 | 2.0 | 106.0 s | 106.0 s |
| 14 | 30 s | 1 | 0 | 2938 | 2.0 | 89.7 s | 89.7 s |
| 15 | 30 s | 3 | 0 | 3384 | 6.0 | 107.2 s | 160.9 s |
| 16 | 30 s | 1 | 0 | 4130 | 2.0 | 136.3 s | 136.3 s |
| 17 | 30 s | 0 | 0 | 4002 | 0.0 | none | none |
| 18 | 30 s | 2 | 0 | 4238 | 4.0 | 138.9 s | 173.5 s |
| 19 | 30 s | 1 | 0 | 4250 | 2.0 | 144.7 s | 144.7 s |

First failure or refusal on an ordinary site: refused:busy (slow) at 480 s, with 5 clients running.

