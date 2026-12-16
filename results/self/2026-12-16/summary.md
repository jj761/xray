Landing page (`/`) of the production build, served by `vite preview` on 127.0.0.1. Lighthouse 13.8.0, headless Chrome 159, default throttling. The laptop was running other containers at the same time.

| Run | Form factor | Performance | Accessibility | Best practices | SEO | FCP s | LCP s | TBT ms | CLS | Speed Index s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | mobile | 99 | 100 | 100 | 100 | 0.77 | 0.77 | 93 | 0.001 | 0.77 |
| 2 | mobile | 81 | 100 | 100 | 100 | 0.77 | 0.77 | 768 | 0.000 | 1.25 |
| 3 | mobile | 97 | 100 | 100 | 100 | 0.77 | 0.77 | 207 | 0.001 | 0.80 |
| 1 | desktop | 100 | 100 | 100 | 100 | 0.22 | 0.22 | 0 | 0.000 | 0.23 |

Mobile median: performance 97 (81 to 99), accessibility 100. Run 2 differs only in blocking time; load and paint times are the same as the other runs.

Landing JavaScript: one file, 351,636 bytes, 109,794 bytes gzipped (budget 120 KB). CSS: 22,526 bytes, 5,737 gzipped. Fonts: 5 latin woff2 files, 108 KB on disk. Total transfer for the page as Lighthouse measured it: 192,051 bytes.

## Redesigned landing page

Same setup (Lighthouse 13.8.0, headless Chrome 159, `vite preview` on 127.0.0.1), files `landing-redesign-*.json`. Machine CPU load was 29 to 43% during these runs; earlier runs under 84% load ranged from 51 to 96 and are not kept.

| Run | Form factor | Performance | Accessibility | Best practices | SEO | FCP s | LCP s | TBT ms | CLS | Speed Index s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | mobile | 95 | 100 | 100 | 100 | 1.95 | 2.57 | 5 | 0.000 | 2.38 |
| 2 | mobile | 96 | 100 | 100 | 100 | 1.08 | 2.45 | 131 | 0.000 | 1.77 |
| 3 | mobile | 97 | 100 | 100 | 100 | 1.08 | 2.43 | 101 | 0.000 | 1.71 |
| 1 | desktop | 99 | 100 | 100 | 100 | 0.54 | 0.59 | 0 | 0.015 | 0.97 |

Mobile median: performance 96 (95 to 97), accessibility 100. 25 requests, all to the page's own host; 198,012 bytes transferred: scripts 84,417, CSS 37,266, fonts 66,268.
