# Scoring

Every grade is computed by a function in `packages/scoring` from named constants. The tables
below repeat those constants, and `packages/scoring/src/doc-tables.test.ts` fails if a table
and the code disagree. Grades run A, B, C, D, F. Every grade is shown with its explanation.

Overview and Tech stack have no grade.

## Speed

The base grade comes from the Lighthouse performance score (the median when more than one run
is used).

| Grade | Lighthouse performance score |
| ----- | ---------------------------- |
| A     | 90 or more                   |
| B     | 75 or more                   |
| C     | 50 or more                   |
| D     | 30 or more                   |
| F     | below 30                     |

When Chrome UX Report has real-user data for the page or its origin and any Core Web Vital at
the 75th percentile is poor by Google's thresholds, the grade is capped.

| Real-user metric (p75) | Poor when above |
| ---------------------- | --------------- |
| LCP                    | 4000 ms         |
| INP                    | 500 ms          |
| CLS                    | 0.25            |

Cap when any of them is poor: **C**.

When CrUX has no data, the grade comes from Lighthouse alone and the report says that real-user
data is missing. When Lighthouse did not finish, there is no speed grade.

When several runs were used and their scores fall in different grades, the explanation names
both ("between B and C"); the grade itself comes from the median.

### Worked example

Lighthouse scores 82, so the base grade is B. CrUX reports LCP p75 of 4300 ms, INP 180 ms and
CLS 0.05. LCP is above 4000 ms, so the grade is capped at C:

> C: Lighthouse performance 82 of 100. Capped at C: real users see poor LCP.

## Security

Points for each check, out of 100:

| Check                                                            | Points |
| ---------------------------------------------------------------- | ------ |
| HTTPS with a valid certificate and a redirect from HTTP          | 25     |
| HSTS with max-age of at least 15552000 seconds (180 days)        | 15     |
| Content-Security-Policy                                          | 15     |
| Content-Security-Policy without 'unsafe-inline' for scripts      | 5      |
| X-Content-Type-Options: nosniff                                  | 10     |
| Clickjacking protection (X-Frame-Options or CSP frame-ancestors) | 10     |
| Referrer-Policy                                                  | 5      |
| All first-party cookies Secure                                   | 10     |
| No mixed content                                                 | 5      |

| Grade | Share of points |
| ----- | --------------- |
| A     | 85 or more      |
| B     | 70 or more      |
| C     | 50 or more      |
| D     | 30 or more      |
| F     | below 30        |

An invalid certificate (expired, not trusted, or not issued for the site's name) is an automatic
F.

How each check is read:

- **HTTPS** passes when the page ends on `https://`, the certificate is valid, and the `http://`
  address either redirects to HTTPS or does not answer at all.
- **HSTS** counts only on an HTTPS page; `includeSubDomains` is reported but earns nothing extra.
- **Content-Security-Policy** counts when the enforcing header is present (`-Report-Only` does
  not count). The script rule is `script-src`, or `default-src` when there is no `script-src`.
  The extra points need a script rule without `'unsafe-inline'`; `'unsafe-inline'` next to a
  nonce or hash is ignored by browsers, so it passes. A policy with no script rule at all does
  not restrict scripts and earns no extra points.
- **Clickjacking** passes with `frame-ancestors` in the CSP or `X-Frame-Options` of `DENY` or
  `SAMEORIGIN`.
- **Referrer-Policy** passes with any valid value except `unsafe-url` and
  `no-referrer-when-downgrade`, which send the full address to other sites.
- **Cookies** are the ones the page set before any interaction. First party is the page's
  registrable domain (or the same company, as in the Speed section). A page that sets no
  first-party cookies passes.
- **Mixed content** is a plain `http://` request from an HTTPS page. A plain HTTP page fails
  this check.

`Permissions-Policy`, `Cross-Origin-Opener-Policy`, SPF and DMARC are reported with pass, weak
or missing but earn no points.

When the browser could not load the page, the cookie and mixed content checks cannot be
measured. The grade then uses the share of the points that could be measured, and the
explanation names what was not measured:

> A: 85 of 85 measured points (100 of 100). Not measured: Secure cookies, no mixed content.

### Worked example

A page on HTTPS with a valid certificate and a redirect from HTTP (25), HSTS for a year (15),
`X-Content-Type-Options: nosniff` (10), `X-Frame-Options: SAMEORIGIN` (10), Secure cookies (10)
and no mixed content (5), but no Content-Security-Policy and no Referrer-Policy, has 75 points:

> B: 75 of 100 points. Missing: CSP, CSP without 'unsafe-inline', Referrer-Policy.

## Privacy

The privacy grade counts the distinct third-party companies in the advertising or analytics
categories that the page contacted before any interaction. Companies and categories come from
the third-party-web dataset.

| Grade | Advertising or analytics companies |
| ----- | ---------------------------------- |
| A     | 0                                  |
| B     | 1 to 2                             |
| C     | 3 to 5                             |
| D     | 6 to 10                            |
| F     | more than 10                       |

When the browser could not load the page, there is no privacy grade.

### Worked example

A page that loads Google Analytics, Google Tag Manager and Hotjar contacts two analytics
companies (Google Tag Manager is a tag manager, not analytics):

> B: 2 advertising or analytics companies contacted before any interaction (Google Analytics, Hotjar).
