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
evidence: Next.js and Gatsby imply React, Nuxt implies Vue, SvelteKit implies Svelte, WooCommerce
implies WordPress, Shopify's storefront implies Shopify's CDN only when the CDN requests appear.
Do not label something because it is common alongside another (React does not imply webpack).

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

## Owner spot check

The owner checks 20 random labeled sites against the live site and the snapshot, and records
the result here: the sites checked, the labels added or removed, and the agreement (labels kept
unchanged divided by labels after the check).

Spot check: not done yet.
