# Site design

Layout "Inspector": dense panes, a load timeline across the top of every report, findings on the
left and their evidence on the right. Tokens live in `src/styles.css`.

## Rules

- No overall score. Each grade sits next to its reason.
- Missing data is never blank and never zero: it says "Not measured" and why.
- Nothing depends on colour alone. Grades are a letter in a box (a dashed box with "?" when there
  is no grade), results carry a text word and a mark, links are underlined, waterfall phases are
  also named in hidden text and in the row details.
- No gradients, glows, shadows, card grids, icons for decoration or entrance animations.
- Every number shown comes from the report. The sample report is labelled "Sample data".

## Type

Instrument Sans for text, JetBrains Mono for addresses, headers, times and tables of measurements.
Both are self-hosted, latin subset only.

| Use                            | Size                          |
| ------------------------------ | ----------------------------- |
| Report host name               | 17 px, 600                    |
| Section heading                | 16 px, 600                    |
| Landing and text pages         | 15 px                         |
| Report body                    | 14 px                         |
| Tables, notes, timeline labels | 13 px, the smallest size used |

## Colour

One accent. Light and dark follow the system setting. Every text colour passes 4.5:1 on each
background it is used on in both themes (checked by axe in the browser tests).

| Token    | Light      | Dark       | Use                                        |
| -------- | ---------- | ---------- | ------------------------------------------ |
| bg       | #ffffff    | #121416    | page                                       |
| panel    | #fafafb    | #181b1e    | rails, inspector                           |
| ink      | #16181c    | #e6e8eb    | text                                       |
| muted    | #5a5f68    | #a4abb4    | secondary text                             |
| line     | #d4d6da    | #33383e    | rules and borders                          |
| accent   | #0b5e5a    | #5cc2ba    | links, focus, the "all trackers in" marker |
| tint     | #eef5f4    | #16302d    | tracker lanes, selected finding            |
| p1 to p5 | teal steps | teal steps | waterfall phases; "wait" is also striped   |

## Spacing and shape

Spacing on a 4 px grid. Radius 3 px on buttons and inputs, 2 px on grade boxes, none on panes.
Borders are 1 px; the selected finding has a 2 px accent rule on its left. Buttons are at least
32 px tall, over the 24 px WCAG 2.2 minimum; rows of the phone request list are 44 px.

## Motion

A section that arrives during a live scan fades in over 240 ms, once. With reduced motion there
is no animation. Nothing else moves.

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
touch a neighbour (8 px gap), and flipped left at the right edge. Placement reruns on resize,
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
