# Site design

Two pages. The landing page (`index.html`) is static HTML built on a small design kit served
from `public/assets`, plus `src/landing.ts` for the scan form and `src/landing.css`. The app
(`app.html`, React) holds the live scan, reports and the text pages, in the "Inspector" layout:
dense panes, a load timeline across the top of every report, findings on the left and their
evidence on the right. App tokens live in `src/styles.css`; the landing page's palette is the
`:root` block in `index.html`. Both use the same colours and faces.

The server sends `/` to `index.html` and every other path without a file extension to
`app.html` (the Vite plugin in `vite.config.ts` does the same in development and preview).

## Rules

- No overall score. Each grade sits next to its reason.
- Missing data is never blank and never zero: it says "Not measured" and why.
- Nothing depends on colour alone. Grades are a letter in a box (a dashed box with "?" when there
  is no grade), results carry a text word and a mark, links are underlined, waterfall phases are
  also named in hidden text and in the row details.
- Every number shown comes from the report. On the landing page every figure in the drawn report
  windows is taken from the sample report; the sample itself is labelled "Sample data" when it
  is opened.
- The app has no gradients, glows, card grids or entrance animations. The landing page has one
  entrance on the hero, one scroll moment (the three scan stages) and the kit's hover motion.

## Type

Funnel Display for headings, Funnel Sans for text, DM Mono for addresses, headers, times and
tables of measurements. All three are self-hosted (`src/fonts.css`), latin subset only, so no
page makes a request to a font service.

| Use                            | Size                          |
| ------------------------------ | ----------------------------- |
| Landing h1                     | 72 px, 40 px on phones        |
| Report host name               | 17 px, 500                    |
| Section heading                | 16 px, 500                    |
| Landing and text pages         | 15 px                         |
| Report body                    | 14 px                         |
| Tables, notes, timeline labels | 13 px, the smallest size used |

## Colour

Warm stone ground, ink text, one muted blueprint-blue accent, a cool mist band and a dark ink band for contrast. The primary button is a dusty slate blue (#46648f) with soft stone text. Every page uses the one light theme, whatever the system setting; the only dark area is the closing band of the landing page. Every text colour passes 4.5:1 on each background it is used on
(checked by axe in the browser tests).

| Token    | Light      | Use                                        |
| -------- | ---------- | ------------------------------------------ |
| bg       | #dfdedb    | page                                       |
| panel    | #e8e7e4    | rails, inspector                           |
| ink      | #26251e    | text                                       |
| muted    | #55534b    | secondary text                             |
| line     | #bdbbb5    | rules and borders                          |
| accent   | #34568f    | links, focus, the "all trackers in" marker |
| tint     | #d3d9de    | tracker lanes, selected finding            |
| p1 to p5 | blue steps | waterfall phases; "wait" is also striped   |

## Spacing and shape

Spacing on a 4 px grid. Square corners everywhere. Borders are 1 px; the selected finding has a
2 px accent rule on its left. Buttons are at least 32 px tall, over the 24 px WCAG 2.2 minimum;
rows of the phone request list are 44 px.

## Motion

In the app, a section that arrives during a live scan fades in over 240 ms, once. On the landing
page the hero enters once on load, the three scan stages are held in place while they open one
at a time, the drawn report windows cycle slowly, and buttons and links answer the pointer. With
reduced motion nothing moves and nothing stays hidden.

## Widths

| Width          | Layout                                                         |
| -------------- | -------------------------------------------------------------- |
| below 560 px   | timeline becomes a vertical list of first contacts             |
| below 640 px   | waterfall becomes a list; wide tables scroll inside themselves |
| below 1024 px  | grades in a row of three above the findings                    |
| 1024 px and up | grades in a sticky left rail                                   |
| 1280 px and up | evidence in a sticky inspector beside the findings             |

## Timeline labels

Labels are measured in the loaded font, placed left to right in the first row where they do not
touch a neighbour (8 px gap; the landing page's drawn timeline uses the same code), and flipped left at the right edge. Placement reruns on resize,
zoom and font load. If a lane would need more than 6 rows, the names are listed under the
timeline instead. A browser test checks at four widths that no two label boxes intersect.

## Components

| Component               | File                       | Notes                                                                               |
| ----------------------- | -------------------------- | ----------------------------------------------------------------------------------- |
| Grade mark              | `components/Grade.tsx`     | `role="img"`, label "Grade C" or "No grade"                                         |
| Load timeline           | `components/Timeline.tsx`  | drawing hidden from screen readers; the caption lists every tracker with its time   |
| Findings and inspector  | `components/Findings.tsx`  | buttons with `aria-expanded`; Previous and Next in the inspector                    |
| Waterfall               | `components/Waterfall.tsx` | table with filters (`aria-pressed`), 30 rows then "Show all", row details on demand |
| Section shell           | `components/Sections.tsx`  | heading, grade and reason, waiting and failed states                                |
| Privacy precision table | `components/Sections.tsx`  | hosts by how precisely they can be placed, never closer than a country              |
