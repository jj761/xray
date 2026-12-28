# Security

Openhood fetches addresses chosen by strangers, so the main risk is server side request forgery
(SSRF): a visitor, or a page we scan, tricking the scanner into contacting something it should
not, such as the cloud metadata service, the local Redis, or another machine on the private
network. This page describes the threat model, each defense, and the tests that prove it.

## Threat model

**Assets worth protecting**

- Cloud instance credentials, reachable through the metadata address 169.254.169.254.
- Redis, Postgres and object storage on the internal network.
- The scanner host itself (loopback services, other containers).
- The availability of the scanner (a hostile page must not exhaust it).

**Attackers**

- A visitor who submits a crafted URL (encoded IP addresses, odd schemes, internal ports).
- A site we scan that redirects us somewhere internal or changes its DNS answer between lookups
  (DNS rebinding).
- A page loaded in the headless browser whose scripts make requests to internal addresses
  (images, fetch, iframes, WebSockets, meta refresh).

**Entry points**

- The URL typed into the scan form and sent to `POST /api/scans`.
- Every redirect `Location` header.
- Every DNS answer.
- Every subresource and navigation made by Chrome, including Lighthouse runs.

## Defenses

Only `packages/netguard` may open outbound connections. An ESLint rule bans `node:http`,
`node:https`, `node:net`, `node:tls` and global `fetch` everywhere else.

| #   | Defense                                                                                            | Where                                 | Status          | Tests (file > group)                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | URL intake: scheme, credentials, port allowlist, no IP literals, hostname rules                    | `parse-url.ts`                        | done            | `packages/netguard/test/ssrf.test.ts > SSRF: intake rejects hostile URLs`                                                                            |
| D2  | IP policy: every non public range, IPv4 mapped, NAT64 and IPv4 compatible forms                    | `ip-policy.ts`                        | done            | `packages/netguard/src/ip-policy.test.ts > isPublicAddress: IPv4 ranges`, `packages/netguard/src/ip-policy.test.ts > isPublicAddress: embedded IPv4` |
| D3  | Pinned resolution: all answers checked, mixed answers refused, one answer per name per scan        | `pin.ts`                              | done            | `packages/netguard/test/ssrf.test.ts > SSRF: resolution is checked and pinned`                                                                       |
| D4  | Connector connects to the pinned IP, keeps SNI and certificate checks on the real name             | `connector.ts`                        | done            | `packages/netguard/test/guarded-fetch.test.ts > guardedFetch and tlsInfo over TLS`                                                                   |
| D5  | Redirects followed by hand, each hop re-validated, 5 hop limit                                     | `guarded-fetch.ts`                    | done            | `packages/netguard/test/ssrf.test.ts > SSRF: redirects are re-checked at every hop`                                                                  |
| D6  | Response size caps and timeouts                                                                    | `guarded-fetch.ts`                    | done            | `packages/netguard/test/guarded-fetch.test.ts > guardedFetch over HTTP`                                                                              |
| D7  | Per scan egress proxy for Chrome and Lighthouse, same policy as D1 to D3                           | `egress-proxy.ts`                     | done            | `packages/netguard/test/egress-proxy.test.ts > egress proxy: hostile traffic is blocked`                                                             |
| D8  | Proxy budgets: 500 requests, 25 MB, 6 connections per host                                         | `egress-proxy.ts`                     | done            | `packages/netguard/test/egress-proxy.test.ts > egress proxy: budgets`                                                                                |
| D9  | Proxy cleanup: no sockets left open after aborted tunnels                                          | `egress-proxy.ts`                     | done            | `packages/netguard/test/egress-proxy.test.ts > egress proxy: cleanup`                                                                                |
| D10 | The test policy cannot exist in production                                                         | `context.ts`                          | done            | `packages/netguard/test/ssrf.test.ts > SSRF: production refuses the test policy`                                                                     |
| D11 | Chrome runs sandboxed as a non root user under a seccomp profile                                   | `apps/worker/Dockerfile`              | done (M0 check) | `pnpm worker:chrome` prints the sandbox status                                                                                                       |
| D12 | Browser requests through the proxy, interception as a second layer, service workers off            | `record.ts`, `browser/route-guard.ts` | done            | `apps/worker/test/browser-egress.browser.test.ts > SSRF: browser egress`                                                                             |
| D13 | Lighthouse through the proxy, no Node side network calls                                           | `apps/worker/src/lighthouse/`         | done            | `apps/worker/test/lighthouse-egress.browser.test.ts > SSRF: lighthouse egress`                                                                       |
| D14 | Worker network isolation and host firewall rules                                                   | infra                                 | planned M9      | production verification in `results/prod-check/`                                                                                                     |
| D15 | Every scan ends within its budget and leaves no browser context or Chrome process behind (rule S2) | `browser/pool.ts`                     | done            | `apps/worker/test/pool.browser.test.ts > hang`, `apps/worker/test/pool.browser.test.ts > crash`, `apps/worker/test/pool.browser.test.ts > cleanup`   |
| D16 | Watchdog closes orphaned contexts and kills leftover processes of its own launches only            | `browser/pool.ts`                     | done            | `apps/worker/test/pool.browser.test.ts > watchdog`                                                                                                   |

A test named in the last column is checked by `packages/netguard/test/security-doc.test.ts`:
the file must exist and contain a group with that name, so the table cannot point at a test
that was renamed or removed.

## How the main attacks are stopped

**Encoded addresses (`http://2130706433`, `http://0x7f.1`, `http://[::ffff:127.0.0.1]`).**
The WHATWG URL parser normalizes these to a standard form. Intake then rejects every IP literal
host, so a public site must be reached by name.

**A name that points at an internal address.** Every DNS answer is checked against the IP
policy. If any answer is not public the whole name is refused.

**DNS rebinding.** A name can answer with a public address for the safety check and a private one
for the connection. The scanner resolves a name once per scan, checks the answer and connects to
that exact address. The test makes a scripted resolver return a public address first and the
metadata address afterwards, and asserts the connection went to the first address and that DNS
was asked once.

**Redirects.** The HTTP client never follows redirects. The scanner reads each `Location`, runs
it through intake and resolution again, and stops at the first refused hop.

**Chrome.** Chrome resolves names itself, so it is pointed at the egress proxy. With an HTTP
proxy Chrome sends hostnames to the proxy, which makes the proxy the single place where names are
resolved and checked. Chrome also skips proxies for localhost unless told otherwise, so the
launch flags include `--proxy-bypass-list=<-loopback>`. A browser test (M3) proves this instead
of assuming it.

**Lighthouse.** Lighthouse drives its own Chrome, launched per run with this run's egress
proxy and the same network flags as the recording pass, so every page request goes through the
proxy. Lighthouse itself runs in Node, so the installed version (13.8.0) was read for network
calls made from Node rather than from Chrome:

- Resource fetches (robots.txt, source maps, `llms.txt`) use the DevTools protocol
  (`Network.loadNetworkResource`), which runs in Chrome and so uses its proxy. Lighthouse
  switches to Node's `fetch` only when `global.isLightrider` is set, which is Google's hosted
  runner. The worker refuses to run with it set.
- Error reports go to Sentry from Node only when `enableErrorReporting` is on. The worker turns
  it off explicitly.
- `chrome-launcher` and Lighthouse's DevTools client connect to Chrome's debugging port on
  loopback. That is the run's own Chrome, not the scanned site.
- No other runtime dependency of Lighthouse opens connections from Node; the library detector's
  `fetch` runs inside the page.

Only the performance category runs. The code reading covers the version installed; the D13
test checks it in practice. It runs the hostile page, with bait that Lighthouse itself follows
(source maps and a web manifest on internal addresses), through the real Lighthouse runner,
records every TCP connection the Node process opens during the run, and allows only the egress
proxy and Chrome's own debugging port. Closing the worker container's network except Redis and
the proxy is the host firewall's job (D14, M9). The test repeats with every Lighthouse upgrade.

**Chrome UX Report.** Real-user data comes from Google's API. The request goes through
`guardedFetch` like every other outbound request, as a POST that never follows redirects, and
the API key travels in a header rather than in the URL.

## Decisions and limits

- IPv6 is allowed only inside `2000::/3`, the range allocated to public hosts. This is stricter
  than the plan's block list and is on purpose.
- The proxy allows public IP literals (a page may load a script from a bare public address) but
  applies the IP policy to them. URL intake for the scan itself rejects all IP literals.
- Non browser requests ask for uncompressed responses, so the scanner never decompresses data
  from a stranger's server.
- The test policy marks one loopback address and one port as public so tests can run a local
  server. It is impossible to construct in production, and the app refuses to start there if the
  related environment variables are set.
- Not covered by netguard alone: an IP address that is public on the internet but internal to a
  particular hosting network. The host firewall (D14) covers private ranges at the network
  level.
