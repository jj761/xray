# Labeling guide

Labels say which technologies a benchmark site really uses. The benchmark scores the detection
engine against them, so they are written from the raw evidence and never from what the engine
reports. This guide was written before any label.

## Files

- `labels/<site>.json`, one per captured site, checked by `labels.ts`:

  ```json
  {
    "site": "example-shop",
    "source": "snapshot",
    "technologies": [
      {
        "id": "shopify",
        "evidence": ["script src cdn.shopify.com/s/files/1/...", "cookie _shopify_y"]
      },
      { "id": "cloudflare", "evidence": ["header server: cloudflare", "header cf-ray"] }
    ],
    "unsure": [
      {
        "id": "jquery",
        "why": "a file named jquery.min.js on the site's own host, no version global"
      }
    ],
    "notes": "optional"
  }
  ```

- `technologies.json`: the vocabulary. Every id used in a label is listed here once with its
  display name and category. Rules use the same id and category; a test checks this.

## How a site is labeled

1. Print the site's evidence with `pnpm exec tsx bench/detect/evidence.ts <site>`: response
   headers, cookie names and flags, script and stylesheet URLs, request hosts with sample paths,
   JS globals that exist, selectors that match, meta tags and DNS records. The engine is not
   run by this command.
2. For each technology the evidence shows, add a label with at least one concrete piece of
   evidence copied from that output.
3. When the snapshot is not enough to decide, check the live site by hand (view source, the
   network panel, response headers) and set `source` to `snapshot+browser`. The label must still
   be visible in the snapshot to count; a technology seen only live goes under `unsure`, since
   no engine could find it in the snapshot.
4. Label every technology the evidence shows, whether or not a rule for it is expected. A
   technology with no rule is a false negative, which is the honest result.

## What counts as present

A technology is present when the page uses it on this visit:

- Its script, stylesheet, font or other file was loaded, or the page made requests to its
  service (analytics beacons, tag requests, API calls to a chat widget).
- A response header of the main document names it (`server: nginx`, `x-powered-by: PHP/8.2`,
  `cf-ray`, `x-vercel-id`, `x-amz-cf-id`).
- It set a cookie whose name belongs to it (`_ga`, `_fbp`, `__stripe_mid`).
- A JS global or DOM marker that only it creates exists (`__NEXT_DATA__`, `#__nuxt`,
  `window.Shopify`).
- For mail and DNS providers: the MX or NS records point to it.

Not enough on its own:

- A host listed in a `content-security-policy` header. CSP lists what may load, not what did.
- `dns-prefetch` or `preconnect` links with no request to that host.
- An SPF `include:` host on its own counts only for a mail sending service (Amazon SES,
  SendGrid, Mailchimp), never for the inbox provider, which comes from MX. (TXT verification
  records are not stored at all: they prove an account exists, not that the site uses it.)
- A generic file name on the site's own host (`/js/app.js`, `bundle.js`).
- A cookie whose name is shared by many products (`session`, `token`).

These go under `unsure` when they are the only evidence.

## Implied technologies

Label an implied technology only when the parent guarantees it by definition, and say so in the
evidence: Next.js, Gatsby and React Helmet imply React, Nuxt implies Vue, SvelteKit implies Svelte, WooCommerce
implies WordPress, Shopify's storefront implies Shopify's CDN only when the CDN requests appear.
Do not label something because it is common alongside another (React does not imply webpack).

## Conventions for common services

Decided while labeling the first sites, then applied to all:

- Google Tag Manager: the `gtm.js` container was loaded. The Google tag alone (`gtag/js`) is not
  Tag Manager, even though it is served from googletagmanager.com.
- Google Analytics: `analytics.js`, `ga.js`, or collection requests (`/g/collect`, `/collect`)
  to google-analytics.com or analytics.google.com, or the `_ga` cookie.
- Google Ads: conversion or remarketing requests (`googleads.g.doubleclick.net/pagead/`,
  `/pagead/conversion`), or the `_gcl_au` cookie.
- Meta Pixel: `fbevents.js` or the `fbq` global. The Facebook SDK (`sdk.js`, the `FB` global)
  is a separate technology.
- Advertising: label the ad platforms whose own script the page loads (Google Ad Manager's
  `gpt.js`, Amazon's `apstag.js`, Prebid.js, an ad network's widget script). Bidder requests,
  user ID modules, encrypted signal providers and cookie sync pixels that the ad stack pulls in
  are not labeled one by one: they change from visit to visit and say nothing about the site.
- A third party's own CDN (a vendor script served from a cloudfront.net host) does not make that
  CDN a technology of the site.
- A CDN can also be labeled from the site's own DNS: a CNAME to `edgekey.net` or `akamaiedge.net`
  is Akamai, to `cloudfront.net` CloudFront, to `fastly.net` Fastly.

- Script libraries: frameworks, UI libraries and well known general libraries are labeled
  (jQuery, jQuery UI, Lodash, Underscore, Moment, core-js, Modernizr, RequireJS, carousels like
  Swiper and slick). Tiny utilities with no global or DOM trace of their own (UA parsers,
  web-vitals, crypto helpers, polyfill bundles) are not.
- webpack: labeled when its runtime is visible, as a `webpack-<hash>.js` runtime chunk (Next.js
  serves one at `/_next/static/chunks/`) or the `webpackJsonp` global. Never inferred from the
  framework alone.
- A library that loads only inside a third party's frame (a chat widget served from the
  vendor's own domain) is not the site's: it goes under `unsure`.
- Mail senders: after the first labels, the SPF record of every site was read again in full and
  each sending service it includes was labeled. An early display cut long records short, and the
  recheck is what made SPF labels consistent across sites.

## Hosting, CDN and servers

- Label a CDN from headers or response hosts it adds (`cf-ray`, `x-cache` with `cloudfront`,
  `x-served-by` with cache node names of Fastly, `akamai` headers), not from IP addresses.
- `server: cloudflare` labels Cloudflare as CDN, not as the web server.
- A PaaS (Vercel, Netlify, Heroku) needs its own header (`x-vercel-id`, `x-nf-request-id`,
  `via: ... vegur`).

## What is not labeled

- Versions. The benchmark scores presence only.
- Technologies of a bot challenge page. Sites blocked by a challenge are left out of the
  benchmark entirely, as are sites whose capture failed.
- Browser built-ins and web standards (Service Worker, WebAssembly, HTTP/2).

## Categories

The category comes from `technologies.json`, from the closed list in `docs/rules-schema.md`.
Each technology has one category, the one that best answers "what does the site use it for".

## Order of work and corrections

Most sites were labeled before rules existed for them. When a run on the dev split disagreed
with a label, the evidence was read again and the side that was wrong was fixed: the rule when
it matched something the conventions above exclude, the label when it had missed a technology
the evidence shows. Labels were never changed to agree with a rule without that evidence.

The sites captured last were labeled blind, before any rule ran on them, so the first run on
their dev half is a score on sites the rules had never seen. `docs/benchmark.md` gives that
score next to the tuned one, and lists the label corrections made after it.

Test split labels are written the same way but are never compared with rule output until the
final evaluation.

## Owner spot check

The owner checks 20 random labeled sites against the live site and the snapshot, and records
the result here: the sites checked, the labels added or removed, and the agreement (labels kept
unchanged divided by labels after the check).

Spot check: not done yet.
