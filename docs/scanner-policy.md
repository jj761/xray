# Scanner policy

Openhood loads one page of a website when a visitor asks for it. This page explains what the
scanner does, how it identifies itself, and how a site owner can stop it.

## How the scanner identifies itself

Every request carries the User-Agent token `OpenhoodScanner`, followed by a link to this page.
Requests made directly by the scanner send `OpenhoodScanner/1.0 (+https://<our domain>/scanner)`.
Requests made by the headless browser send the browser's own User-Agent (it names
`HeadlessChrome`) with the same `OpenhoodScanner/1.0 (+https://<our domain>/scanner)` at the end, so
the page renders as it would for that browser and the scanner is still easy to recognize.
Lighthouse runs send Lighthouse's own phone User-Agent (an Android Moto G phone with Chrome),
again with `OpenhoodScanner/1.0 (+https://<our domain>/scanner)` at the end.

## What one scan does

- It fetches `/robots.txt` once.
- If allowed, it fetches the page the visitor asked for, following up to 5 redirects.
- It opens one TLS connection to read the certificate and the negotiated protocol.
- For an HTTPS page, it requests the site's `http://` address once to see whether it redirects
  to HTTPS (following up to 5 redirects; at most 512 KB of the answer is read).
- It looks up the site's DNS records (MX, TXT, NS, the host's CNAME, and the DMARC record at
  `_dmarc`). These are questions to DNS servers, not connections to the site.
- It loads the page in a headless browser twice: once at desktop size to record what the page
  loads, and once at phone size for a screenshot. These loads also fetch the page's images,
  scripts and styles.
- It runs Lighthouse on the page three times, each with a fresh browser, to measure speed. If
  one run fails (the page does not load or takes longer than 45 seconds), the others are
  skipped.

So one scan is **at most 5 loads of the page** (2 browser loads and up to 3 Lighthouse runs),
plus the direct requests for the page itself, its `http://` address and `robots.txt`. Three Lighthouse runs, rather
than one, because a single run's score moves by more than 10 points too often to be trusted
(see the variance study in `docs/benchmark.md`).

The browser does not keep cookies or storage between scans, does not register service workers,
and never contacts private or internal addresses: every request it makes goes through the same
network checks as the direct requests.

There is no crawling: the scanner never follows links to other pages of the site.

## Limits that protect sites

- At most one fresh scan of a registrable domain (for example `example.com`, including all its
  subdomains) per minute, whoever asks.
- A finished report is reused for 24 hours. A visitor can ask for a new scan of the same page
  at most once an hour.
- Hard caps per scan, for both browser loads together: 500 requests, 25 MB transferred, 6
  connections to one host at a time.
- A scan ends within 60 seconds whatever the page does; the browser part has 25 seconds.

## robots.txt

The scanner reads `/robots.txt` before loading the page and follows the rules written for it:

- A group that names `OpenhoodScanner` and disallows the requested path stops the scan. The visitor
  sees "The site's robots.txt asks this scanner to stay away."
- A disallow that applies only through `User-agent: *` does not stop the scan; the report notes it.

The reason for the second rule: a scan is a single page load requested by a person, closer to
that person opening the page than to a crawler indexing a site, and many sites disallow `*`
broadly to keep search crawlers out of sections a person may still visit. A site owner who does
not want Openhood scans at all can say so precisely with:

```
User-agent: OpenhoodScanner
Disallow: /
```

If `/robots.txt` is missing (4xx), the scan goes ahead. If it answers with a server error (5xx)
or cannot be fetched, the scan goes ahead and the report says robots.txt could not be checked.

## Opting out completely

Site owners can ask for their domain to be added to the denylist. A denylisted domain, and every
subdomain of it, is refused before any request is made.
