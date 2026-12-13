# Detection benchmark, test split, 2026-12-13

Rules 85ea0f3af6c1 (287 technologies). 39 sites scored, 18 left out.

| Scope | TP | FP | FN | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All (micro) | 429 | 16 | 71 | 96.4% | 85.8% | 90.8% |
| All (macro, 211 technologies) | | | | 94.6% | 73.5% | 71.3% |
| ab-testing | 2 | 0 | 2 | 100.0% | 50.0% | 66.7% |
| advertising | 83 | 4 | 9 | 95.4% | 90.2% | 92.7% |
| analytics | 43 | 1 | 13 | 97.7% | 76.8% | 86.0% |
| auth | 5 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| build-tool | 3 | 1 | 3 | 75.0% | 50.0% | 60.0% |
| cdn | 24 | 1 | 4 | 96.0% | 85.7% | 90.6% |
| chat | 8 | 0 | 2 | 100.0% | 80.0% | 88.9% |
| cms | 11 | 1 | 2 | 91.7% | 84.6% | 88.0% |
| consent | 12 | 0 | 1 | 100.0% | 92.3% | 96.0% |
| dns-provider | 31 | 1 | 2 | 96.9% | 93.9% | 95.4% |
| ecommerce | 2 | 1 | 0 | 66.7% | 100.0% | 80.0% |
| email | 40 | 0 | 3 | 100.0% | 93.0% | 96.4% |
| fonts | 17 | 2 | 1 | 89.5% | 94.4% | 91.9% |
| hosting | 6 | 0 | 1 | 100.0% | 85.7% | 92.3% |
| js-framework | 21 | 1 | 0 | 95.5% | 100.0% | 97.7% |
| js-library | 26 | 1 | 6 | 96.3% | 81.3% | 88.1% |
| language | 3 | 0 | 2 | 100.0% | 60.0% | 75.0% |
| misc | 17 | 0 | 10 | 100.0% | 63.0% | 77.3% |
| monitoring | 12 | 0 | 2 | 100.0% | 85.7% | 92.3% |
| paas | 4 | 1 | 0 | 80.0% | 100.0% | 88.9% |
| payments | 3 | 0 | 1 | 100.0% | 75.0% | 85.7% |
| search | 3 | 0 | 1 | 100.0% | 75.0% | 85.7% |
| security | 7 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| server | 9 | 0 | 1 | 100.0% | 90.0% | 94.7% |
| session-replay | 7 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| site-builder | 0 | 0 | 3 | n/a | 0.0% | 0.0% |
| tag-manager | 20 | 0 | 0 | 100.0% | 100.0% | 100.0% |
| ui-library | 7 | 0 | 1 | 100.0% | 87.5% | 93.3% |
| video | 3 | 1 | 1 | 75.0% | 75.0% | 75.0% |

## False positives

- airbnb: amazon-route-53
- chaayos: sveltekit
- github: github-pages
- gymshark: webpack
- gymshark: contentful
- gymshark: shopify
- hubspot: google-campaign-manager
- iisc: font-awesome
- livemint: pubmatic
- postman: amazon-cloudfront
- slack: highlightjs
- squarespace: spotify-pixel
- squarespace: statsig
- thehindu: pubmatic
- thehindu: font-awesome
- thehindu: google-ima

## False negatives

- airbnb: the-trade-desk
- airbnb: podscribe
- europa: piwik-pro
- gitlab: marketo-measure
- gitlab: cloudinary
- gymshark: opennext
- gymshark: applovin
- gymshark: dynamic-yield
- gymshark: mparticle
- gymshark: algolia
- ikea: microsoft-365
- ikea: csc-dns
- joespizza: squarespace
- joespizza: yui
- livemint: magnite
- livemint: chartbeat
- livemint: moengage
- mailchimp: optimizely
- mailchimp: oracle-eloqua
- mailchimp: liveperson
- mailchimp: infinity-tracking
- mailchimp: brightedge
- mailchimp: cisco-secure-email
- mailchimp: netsuite
- paytm: appsflyer
- paytm: core-js
- paytm: express
- slack: clearbit
- slack: qualtrics
- spotify: google-cloud
- spotify: fastly-insights
- spotify: salesforce
- spotify: hubspot
- squarespace: squarespace
- squarespace: google-analytics
- squarespace: teads
- squarespace: podsights
- squarespace: podscribe
- squarespace: horizon-next
- stanford: turbopack
- stanford: storyblok
- stanford: dns-made-easy
- stanford: qualtrics
- thehindu: cdnjs
- thehindu: chartbeat
- thehindu: jw-player
- thehindu: trustarc
- thehindu: opinary
- unacademy: nginx
- unacademy: vercel-analytics
- webflow: webflow
- webflow: gsap
- webflow: three-js
- webflow: webpack
- webflow: webfont-loader
- webflow: cdnjs
- webflow: jetboost
- webflow: qualified
- webflow: clearbit
- webflow: stackadapt
- webflow: mailjet
- webflow: salesforce
- who: sitefinity
- who: aspnet
- who: azure-application-insights
- who: gsap
- who: cdnjs
- who: kendo-ui
- who: select2
- who: monsido
- who: fundraise-up

## Sites left out

- adidas: http_error (403)
- ajio: http_error (403)
- bigbasket: http_error (403)
- bluebottle: blocked_by_site (Cloudflare)
- bookmyshow: blocked_by_site (Cloudflare)
- ebay: http_error (403)
- etsy: blocked_by_site (DataDome)
- freshworks: blocked_by_site (Cloudflare)
- india-gov: failed (connect_error)
- irctc: failed (http_error)
- mamaearth: failed (timeout)
- medium: blocked_by_site (Cloudflare)
- moneycontrol: blocked_by_site (Akamai)
- myntra: failed (http_error)
- ndtv: http_error (403)
- pepperfry: http_error (403)
- policybazaar: failed (http_error)
- zendesk: failed (timeout)
