Landing page (`/`) of the production build, served by `vite preview` on 127.0.0.1. Lighthouse 13.8.0, headless Chrome 159, default throttling. The laptop was running other containers at the same time.

| Run | Form factor | Performance | Accessibility | Best practices | SEO | FCP s | LCP s | TBT ms | CLS | Speed Index s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | mobile | 99 | 100 | 100 | 100 | 0.77 | 0.77 | 93 | 0.001 | 0.77 |
| 2 | mobile | 81 | 100 | 100 | 100 | 0.77 | 0.77 | 768 | 0.000 | 1.25 |
| 3 | mobile | 97 | 100 | 100 | 100 | 0.77 | 0.77 | 207 | 0.001 | 0.80 |
| 1 | desktop | 100 | 100 | 100 | 100 | 0.22 | 0.22 | 0 | 0.000 | 0.23 |

Mobile median: performance 97 (81 to 99), accessibility 100. Run 2 differs only in blocking time; load and paint times are the same as the other runs.

Landing JavaScript: one file, 351,636 bytes, 109,794 bytes gzipped (budget 120 KB). CSS: 22,526 bytes, 5,737 gzipped. Fonts: 5 latin woff2 files, 108 KB on disk. Total transfer for the page as Lighthouse measured it: 192,051 bytes.
