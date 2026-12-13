# Detection benchmark, dev split, 2026-12-13

Rules 85ea0f3af6c1 (287 technologies). 64 sites scored, 22 left out.

| Scope | TP | FP | FN | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All (micro) | 777 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| All (macro, 243 technologies) | | | | 100.0% | 100.0% | 100.0% |
| ab-testing | 6 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| advertising | 112 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| analytics | 76 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| auth | 9 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| build-tool | 11 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| cdn | 53 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| chat | 12 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| cms | 18 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| consent | 17 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| dns-provider | 53 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| ecommerce | 7 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| email | 78 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| fonts | 20 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| hosting | 6 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| js-framework | 57 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| js-library | 57 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| language | 7 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| misc | 23 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| monitoring | 26 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| paas | 18 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| payments | 5 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| search | 1 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| security | 13 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| server | 14 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| session-replay | 15 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| site-builder | 2 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| tag-manager | 35 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| ui-library | 21 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| video | 5 | 0 | 0 | 100.0% | 100.0% | 100.0% |

## False positives

None.

## False negatives

None.

## Sites left out

- amazon-in: blocked_by_site (AWS WAF)
- hindustantimes: failed (timeout)
- indianexpress: failed (timeout)
- justdial: failed (http_error)
- makemytrip: failed (http_error)
- meesho: http_error (403)
- naturesbasket: http_error (403)
- naukri: blocked_by_site (Akamai)
- nykaa: failed (http_error)
- nytimes: blocked_by_site (DataDome)
- ox-ac: blocked_by_site (Cloudflare)
- paypal: blocked_by_site (DataDome)
- reuters: http_error (401)
- stackoverflow: blocked_by_site (Cloudflare)
- swiggy: http_error (403)
- tatacliq: blocked_by_site (Cloudflare)
- theslumberjack: blocked_by_site (Cloudflare)
- thesouledstore: http_error (403)
- uidai: http_error (500)
- un: http_error (403)
- yourstory: blocked_by_site (Cloudflare)
- zomato: failed (http_error)
