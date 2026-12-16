Run length: 1239 s, 320 scan requests with an outcome.

| Outcome | Count |
| --- | --- |
| refused:busy | 248 |
| done | 65 |
| stream_ended_early:0 | 7 |

| Duration | Count | p50 | p95 | max |
| --- | --- | --- | --- | --- |
| End to end (client) | 65 | 55.1 s | 141.1 s | 164.1 s |
| Scan (server, done only) | 65 | 25.1 s | 61.3 s | 78.9 s |
| Stage queued | 65 | 25.0 s | 105.7 s | 114.6 s |
| Stage intake | 65 | 0.0 s | 0.0 s | 0.0 s |
| Stage quick | 65 | 0.0 s | 0.0 s | 0.0 s |
| Stage recording | 65 | 2.6 s | 25.0 s | 25.1 s |
| Stage lighthouse | 43 | 29.1 s | 61.8 s | 69.8 s |

| Clients | Time at level | Done | Failed | Refused | Done per minute | End to end p50 | p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 205 s | 12 | 0 | 0 | 3.5 | 16.8 s | 139.7 s |
| 2 | 204 s | 11 | 0 | 0 | 3.2 | 25.1 s | 61.4 s |
| 4 | 218 s | 12 | 0 | 0 | 3.3 | 47.3 s | 97.4 s |
| 8 | 181 s | 10 | 0 | 12 | 3.3 | 88.9 s | 141.5 s |
| 11 | 21 s | 0 | 0 | 2 | 0.0 | none | none |
| 12 | 180 s | 15 | 0 | 59 | 5.0 | 88.6 s | 140.9 s |
| 20 | 180 s | 3 | 0 | 164 | 1.0 | 158.9 s | 164.1 s |

First failure or refusal on an ordinary site: refused:busy (slow) at 559 s, with 7 clients running.

124 samples over 20.5 minutes.

| Measure | Mean, first 5 min | Mean, last 5 min | Max |
| --- | --- | --- | --- |
| load-worker_mem_mib | 438.3 | 438.0 | 766 |
| worker_node_rss_mib | 338.8 | 339.5 | 443 |
| worker_chrome_processes | 6.4 | 6.4 | 8 |
| load-lighthouse_mem_mib | 1341.9 | 1485.6 | 1672 |
| lighthouse_chrome_processes | 13.4 | 15.3 | 19 |
| load-api_mem_mib | 171.6 | 172.4 | 173 |
| redis_mem_mib | 14.2 | 15.0 | 15 |
| postgres_mem_mib | 41.7 | 42.0 | 46 |
| queue_waiting | 0.0 | 3.8 | 6 |

Watchdog orphan counter: 0 at the start, 0 at the end.
