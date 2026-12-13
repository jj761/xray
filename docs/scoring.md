# Scoring

Every grade is computed by a function in `packages/scoring` from named constants. The tables
below repeat those constants, and `packages/scoring/src/doc-tables.test.ts` fails if a table
and the code disagree. Grades run A, B, C, D, F. Every grade is shown with its explanation.

Overview and Tech stack have no grade. Security and privacy grades come with M6.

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
