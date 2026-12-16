Run length: 1884 s, 73 scan requests with an outcome.

| Outcome | Count |
| --- | --- |
| done | 70 |
| refused:busy | 3 |

| Duration | Count | p50 | p95 | max |
| --- | --- | --- | --- | --- |
| End to end (client) | 70 | 42.6 s | 149.1 s | 166.0 s |
| Scan (server, done only) | 70 | 38.3 s | 80.2 s | 115.9 s |
| Stage queued | 70 | 0.0 s | 90.9 s | 114.5 s |
| Stage intake | 70 | 0.0 s | 0.0 s | 0.5 s |
| Stage quick | 70 | 0.0 s | 0.0 s | 0.1 s |
| Stage recording | 70 | 3.5 s | 25.1 s | 25.8 s |
| Stage lighthouse | 55 | 40.7 s | 78.7 s | 104.1 s |

| Clients | Time at level | Done | Failed | Refused | Done per minute | End to end p50 | p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 160 s | 17 | 0 | 0 | 6.4 | 18.5 s | 45.5 s |
| 1 | 736 s | 26 | 0 | 0 | 2.1 | 38.3 s | 80.7 s |
| 2 | 601 s | 18 | 0 | 0 | 1.8 | 51.2 s | 147.6 s |
| 3 | 121 s | 0 | 0 | 0 | 0.0 | none | none |
| 4 | 92 s | 6 | 0 | 0 | 3.9 | 118.9 s | 166.0 s |
| 5 | 146 s | 3 | 0 | 3 | 1.2 | 156.1 s | 164.6 s |
| 6 | 27 s | 0 | 0 | 0 | 0.0 | none | none |

First failure or refusal on an ordinary site: refused:busy (slow) at 1250 s, with 5 clients running.

192 samples over 32.3 minutes.

| Measure | Mean, first 5 min | Mean, last 5 min | Max |
| --- | --- | --- | --- |
| load-worker_mem_mib | 464.0 | 432.8 | 1359 |
| worker_node_rss_mib | 355.9 | 340.6 | 435 |
| worker_chrome_processes | 6.3 | 5.9 | 8 |
| load-lighthouse_mem_mib | 1475.2 | 1419.2 | 1729 |
| lighthouse_chrome_processes | 14.4 | 10.3 | 19 |
| load-api_mem_mib | 172.1 | 172.5 | 174 |
| redis_mem_mib | 15.1 | 15.3 | 19 |
| postgres_mem_mib | 43.4 | 43.4 | 47 |
| queue_waiting | 0.0 | 0.1 | 3 |

Watchdog orphan counter: 0 at the start, 0 at the end.
