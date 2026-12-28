# Detection rules

Openhood finds the technologies a site uses with its own rule set in `packages/detect/rules/`. This
page describes the rule format, field by field, and how the engine turns rules into results.
The JSON Schema in [`rules-schema.json`](rules-schema.json) is generated from the same zod schema
the engine loads rules with (`pnpm rules:schema`), so an editor can check a rule while it is
written. A rule that fails the schema stops the worker at startup instead of failing scans.

## A rule

One file per technology, at `packages/detect/rules/<category>/<id>.json`. The folder must be the
rule's category and the file name its id.

```json
{
  "id": "nextjs",
  "name": "Next.js",
  "category": "js-framework",
  "website": "https://nextjs.org",
  "implies": ["react"],
  "excludes": [],
  "signals": {
    "headers": [
      {
        "name": "x-powered-by",
        "value": "^Next\\.js ?([\\d.]+)?",
        "version": "$1",
        "confidence": 100
      }
    ],
    "scriptSrc": [{ "pattern": "/_next/static/", "confidence": 90 }],
    "jsGlobals": [
      { "path": "__NEXT_DATA__", "confidence": 100 },
      { "path": "next.version", "version": "value", "confidence": 100 }
    ],
    "selectors": [{ "css": "#__next", "confidence": 60 }]
  }
}
```

### Top level fields

| Field      | Required | Meaning                                                                                                                   |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `id`       | yes      | Lowercase letters, digits and dashes, at most 64 characters. Unique. Other rules refer to it in `implies` and `excludes`. |
| `name`     | yes      | Display name, at most 80 characters.                                                                                      |
| `category` | yes      | One of the categories below.                                                                                              |
| `website`  | yes      | The technology's own site, `https://` only. Shown next to the detection.                                                  |
| `implies`  | no       | Ids this technology always brings with it, applied transitively. Next.js implies React.                                   |
| `excludes` | no       | Ids that cannot be present together with this one. When both are found, the excluded one is removed.                      |
| `signals`  | yes      | The evidence to look for, by type. Every type is optional.                                                                |

### Fields every signal has

| Field        | Meaning                                                                                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confidence` | 1 to 100, default 100. How sure one match of this signal makes the engine.                                                                                                                            |
| `version`    | Optional, on signal types that match text. `"$1"` to `"$9"` take a capture group of the signal's regex; literal text around it is kept (`"v$1"`). On a JS global, `"value"` takes the global's value. |

Every regex is a JavaScript regular expression source without slashes, at most 300 characters,
matched without regard to case.

### Signal types

| Type          | Fields                                                                             | Matches when                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `headers`     | `name` (lowercase header name), `value` (regex, optional)                          | The main document's response has this header, and its value matches `value` when given.                                              |
| `cookies`     | `name` (regex)                                                                     | A cookie name matches. Cookie values are never read.                                                                                 |
| `scriptSrc`   | `pattern` (regex)                                                                  | The URL of a `<script src>` matches, query and fragment removed.                                                                     |
| `meta`        | `name` (lowercase `name`, `property` or `http-equiv`), `content` (regex, optional) | The page has that meta tag, and its content matches `content` when given.                                                            |
| `jsGlobals`   | `path` (dotted path from `window`, at most 6 parts), `value` (regex, optional)     | The path exists after the page loads, and its value matches `value` when given.                                                      |
| `selectors`   | `css` (a CSS selector)                                                             | At least one element of the final DOM matches.                                                                                       |
| `requestUrls` | `pattern` (regex)                                                                  | Any request the page made matches, query and fragment removed.                                                                       |
| `dns`         | `type` (`MX`, `TXT`, `CNAME` or `NS`), `pattern` (regex)                           | A DNS record of that type matches. Of the TXT records only SPF (`v=spf1 ...`) is kept; verification records are not evidence of use. |

Examples of each:

```json
{ "name": "server", "value": "^nginx(?:/([\\d.]+))?", "version": "$1" }
{ "name": "^_shopify_(y|s)$", "confidence": 60 }
{ "pattern": "^https://js\\.stripe\\.com/v3", "confidence": 100 }
{ "name": "generator", "content": "^WordPress ?([\\d.]+)?", "version": "$1" }
{ "path": "jQuery.fn.jquery", "version": "value" }
{ "css": "[data-reactroot]", "confidence": 50 }
{ "pattern": "^https://www\\.google-analytics\\.com/g/collect" }
{ "type": "MX", "pattern": "aspmx\\.l\\.google\\.com\\.?$" }
```

## How the engine decides

- Each signal that matches adds its confidence once, however many items it matched. A
  technology's confidence is the sum, capped at 100. It is reported when the confidence is at
  least 50, so a signal with confidence 30 needs another signal to count.
- The version comes from the most confident matching signal that yields one.
- `implies` adds the implied technology with the evidence "implied by ...", and the implied one
  can imply further ones. Cycles are cut. `excludes` is applied after.
- Every detection lists every signal that matched as evidence (`type` and `detail`), for example
  `header: server: nginx/1.25.3` or `jsGlobal: window.__NEXT_DATA__ exists`. The report shows
  these under "Why we think this".
- The report stores the rule set version: the first 12 hex characters of a SHA-256 over every
  rule file. Any rule change gives a new version.

## Safety

Rules come from this repository only, but the engine still treats their patterns with care,
since they run on text that sites control:

- At load, each regex is checked for patterns that can take exponential time on a crafted
  input: a repetition that can match more than once inside another one, as in `(a+)+`, is
  refused, as are back references and patterns with more than 25 repetitions. An optional part
  (`x?`) does not count as a repetition.
- Every input to a regex is cut to its first 4096 characters.
- The JS global probe reads property paths with guarded property access. It never calls a
  function, never serializes an object, and returns a value only when it is a string under 100
  characters or a finite number.

## Categories

| Category         | For                                                                             |
| ---------------- | ------------------------------------------------------------------------------- |
| `js-framework`   | Application frameworks: React, Vue, Angular, Next.js, Nuxt, Svelte.             |
| `js-library`     | General script libraries: jQuery, Lodash, core-js.                              |
| `ui-library`     | CSS and component libraries: Tailwind CSS, Bootstrap, Material UI.              |
| `cms`            | Content management: WordPress, Drupal, Ghost, Contentful.                       |
| `site-builder`   | Hosted site builders: Wix, Squarespace, Webflow.                                |
| `ecommerce`      | Shop platforms and cart software: Shopify, Magento, WooCommerce.                |
| `cdn`            | Content delivery networks: Cloudflare, Fastly, Akamai, CloudFront.              |
| `hosting`        | Hosting where the site's files live: GitHub Pages, Firebase Hosting, Amazon S3. |
| `paas`           | Platforms that build and run the site: Vercel, Netlify, Heroku.                 |
| `analytics`      | Visit measurement: Google Analytics, Mixpanel, Plausible.                       |
| `tag-manager`    | Tag loaders: Google Tag Manager, Tealium, Segment.                              |
| `advertising`    | Ad and retargeting tags: Meta Pixel, Google Ads, Criteo.                        |
| `session-replay` | Session recording and heatmaps: Hotjar, Microsoft Clarity, FullStory.           |
| `ab-testing`     | Experiments: Optimizely, VWO.                                                   |
| `consent`        | Cookie consent: OneTrust, Cookiebot.                                            |
| `payments`       | Payment widgets and checkout scripts: Stripe, Razorpay, PayPal.                 |
| `fonts`          | Font services: Google Fonts, Adobe Fonts.                                       |
| `chat`           | Live chat and support widgets: Intercom, Zendesk, Crisp.                        |
| `email`          | Mail providers found through DNS: Google Workspace, Microsoft 365, Zoho Mail.   |
| `dns-provider`   | Name servers: Cloudflare DNS, Amazon Route 53.                                  |
| `server`         | Web servers: nginx, Apache, LiteSpeed, IIS.                                     |
| `language`       | Server languages and runtimes: PHP, ASP.NET, Express.                           |
| `security`       | Bot protection and firewalls: reCAPTCHA, hCaptcha, Imperva.                     |
| `video`          | Video players and hosts: YouTube embeds, Vimeo, JW Player.                      |
| `maps`           | Map embeds: Google Maps, Mapbox.                                                |
| `search`         | Site search: Algolia.                                                           |
| `monitoring`     | Error and performance monitoring: Sentry, New Relic, Datadog RUM.               |
| `auth`           | Sign in services: Auth0, Firebase Auth.                                         |
| `build-tool`     | Bundlers that leave traces: webpack, Vite.                                      |
| `misc`           | Anything else.                                                                  |

## Writing a rule

- Write from the technology's public documentation and from signals seen in the benchmark
  snapshots (`bench/detect/fixtures`). Never copy rules from other rule sets.
- The id and category of a technology in the benchmark come from
  `bench/detect/technologies.json`; a test checks that rules agree with it.
- Prefer signals only this technology produces. A generic signal (a `#root` element, a cookie
  named `session`) gets a confidence below 50 so it cannot make a detection on its own.
- Anchor URL patterns to the host (`^https://js\.stripe\.com/`) so the name appearing in a path
  elsewhere does not match.
- After a change, run `pnpm bench:detect` (dev split) and look at the false positives and
  negatives. The regression test in `pnpm check` fails when precision or recall falls more than
  one point below `bench/detect/baseline.json`.
- A new JS global or selector probe only works on snapshots captured after it was added to the
  probe list (`bench/detect/probes.ts`); older snapshots must be captured again to score it.
