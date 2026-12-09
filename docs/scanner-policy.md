# Scanner policy

X-Ray loads one page of a website when a visitor asks for it. This page explains what the
scanner does, how it identifies itself, and how a site owner can stop it.

## How the scanner identifies itself

Every request carries the User-Agent token `XRayScanner`, followed by a link to this page.
The full string is `XRayScanner/1.0 (+https://<our domain>/scanner)`.

## What one scan does

- It fetches `/robots.txt` once.
- If allowed, it fetches the page the visitor asked for, following up to 5 redirects.
- It opens one TLS connection to read the certificate and the negotiated protocol.
- Later stages (from M3) load the page once in a headless browser, the way a visitor would, and
  run Lighthouse on it. Those loads also fetch the page's images, scripts and styles.

There is no crawling: the scanner never follows links to other pages of the site.

## Limits that protect sites

- At most one fresh scan of a registrable domain (for example `example.com`, including all its
  subdomains) per minute, whoever asks.
- A finished report is reused for 24 hours. A visitor can ask for a new scan of the same page
  at most once an hour.
- Hard caps per scan: 500 requests, 25 MB transferred, 6 connections to one host at a time.

## robots.txt

The scanner reads `/robots.txt` before loading the page and follows the rules written for it:

- A group that names `XRayScanner` and disallows the requested path stops the scan. The visitor
  sees "The site's robots.txt asks this scanner to stay away."
- A disallow that applies only through `User-agent: *` does not stop the scan; the report notes it.

The reason for the second rule: a scan is a single page load requested by a person, closer to
that person opening the page than to a crawler indexing a site, and many sites disallow `*`
broadly to keep search crawlers out of sections a person may still visit. A site owner who does
not want X-Ray scans at all can say so precisely with:

```
User-agent: XRayScanner
Disallow: /
```

If `/robots.txt` is missing (4xx), the scan goes ahead. If it answers with a server error (5xx)
or cannot be fetched, the scan goes ahead and the report says robots.txt could not be checked.

## Opting out completely

Site owners can ask for their domain to be added to the denylist. A denylisted domain, and every
subdomain of it, is refused before any request is made.
