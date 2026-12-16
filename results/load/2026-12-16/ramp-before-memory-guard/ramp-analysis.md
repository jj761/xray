Run length: 1255 s, 357 scan requests with an outcome.

| Outcome | Count |
| --- | --- |
| refused:busy | 293 |
| done | 64 |

| Duration | Count | p50 | p95 | max |
| --- | --- | --- | --- | --- |
| End to end (client) | 64 | 74.6 s | 143.6 s | 157.1 s |
| Scan (server, done only) | 64 | 27.6 s | 63.7 s | 72.9 s |
| Stage queued | 64 | 38.3 s | 108.4 s | 112.2 s |
| Stage intake | 64 | 0.0 s | 0.3 s | 0.4 s |
| Stage quick | 64 | 0.0 s | 0.0 s | 0.7 s |
| Stage recording | 64 | 9.9 s | 27.0 s | 27.5 s |
| Stage lighthouse | 43 | 33.2 s | 58.1 s | 60.3 s |

| Clients | Time at level | Done | Failed | Refused | Done per minute | End to end p50 | p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 227 s | 9 | 0 | 0 | 2.4 | 26.7 s | 152.7 s |
| 2 | 189 s | 11 | 0 | 0 | 3.5 | 26.5 s | 113.1 s |
| 4 | 196 s | 14 | 0 | 0 | 4.3 | 53.7 s | 126.4 s |
| 5 | 39 s | 1 | 0 | 0 | 1.5 | 107.1 s | 107.1 s |
| 6 | 21 s | 1 | 0 | 0 | 2.9 | 85.5 s | 85.5 s |
| 8 | 182 s | 8 | 0 | 45 | 2.6 | 90.0 s | 134.0 s |
| 12 | 181 s | 9 | 0 | 80 | 3.0 | 135.1 s | 157.1 s |
| 20 | 180 s | 10 | 0 | 153 | 3.3 | 115.5 s | 143.9 s |

First failure or refusal on an ordinary site: refused:busy (redirects) at 559 s, with 7 clients running.

133 samples over 21.0 minutes.

| Measure | Mean, first 5 min | Mean, last 5 min | Max |
| --- | --- | --- | --- |
| load-worker_mem_mib | 430.5 | 628.5 | 3071 |
| worker_node_rss_mib | 106.2 | 144.8 | 246 |
| worker_chrome_processes | 6.1 | 6.6 | 8 |
| load-lighthouse_mem_mib | 1088.9 | 1254.6 | 1498 |
| lighthouse_chrome_processes | 12.4 | 12.9 | 19 |
| load-api_mem_mib | 163.7 | 169.9 | 172 |
| redis_mem_mib | 11.9 | 13.2 | 18 |
| postgres_mem_mib | 40.7 | 42.2 | 47 |
| queue_waiting | 0.0 | 3.1 | 5 |

Watchdog orphan counter: 0 at the start, 0 at the end.
