import type { ReactNode } from 'react';
import type {
  FailReason,
  OverviewSection,
  SecuritySection,
  SpeedSection,
  TechSection,
} from '@openhood/shared';
import { formatBytes, formatDuration, plural } from '../lib/format.js';
import { failSentence } from '../lib/messages.js';
import type { GradeLine, Slot } from '../lib/report.js';
import { GradeMark } from './Grade.js';
import { Missing } from './Missing.js';
import { Waterfall } from './Waterfall.js';

/** Heading, grade and reason of a section, then its body or the reason it has none. */
export function SectionShell<T>(props: {
  id: string;
  title: string;
  slot: Slot<T>;
  grade?: GradeLine | undefined;
  /** Shown for sections that are not graded. */
  ungraded?: string;
  settle: boolean;
  children: (data: T) => ReactNode;
}) {
  const { slot } = props;
  return (
    <section
      id={props.id}
      aria-labelledby={`${props.id}-h`}
      className={`scroll-mt-4 border-t border-line pt-4 pb-8 ${props.settle && slot.state !== 'waiting' ? 'settle' : ''}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id={`${props.id}-h`} className="m-0 text-base">
          {props.title}
        </h2>
        {props.ungraded && <span className="note">{props.ungraded}</span>}
      </div>
      {props.grade && (
        <div className="mt-2 flex items-start gap-3">
          <GradeMark grade={props.grade.grade} large />
          <p className="m-0 max-w-[70ch]">
            {props.grade.grade === null && <b className="font-semibold">No grade. </b>}
            {props.grade.reason}
          </p>
        </div>
      )}
      {slot.state === 'waiting' && (
        <p className="note mt-3 mb-0">Not ready yet. This section is still being measured.</p>
      )}
      {slot.state === 'failed' && (
        <p className="mt-3 mb-0">
          <Missing
            what={<b className="font-semibold text-ink">Not available</b>}
            reason={failSentence(slot.reason)}
          />
        </p>
      )}
      {(slot.state === 'ok' || slot.state === 'partial') && (
        <div className="mt-3">{props.children(slot.data)}</div>
      )}
    </section>
  );
}

function Pairs({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-[minmax(9rem,12rem)_minmax(0,1fr)]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="m-0 mb-1 sm:mb-0">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function OverviewBody({ o }: { o: OverviewSection }) {
  const hops = o.redirectChain.length - 1;
  return (
    <>
      <Pairs
        rows={[
          ['Final address', <span className="mono break-all text-[13px]">{o.finalUrl}</span>],
          [
            'Redirects',
            hops <= 0
              ? 'None'
              : `${plural(hops, 'hop', 'hops')}: ${o.redirectChain
                  .slice(0, -1)
                  .map((h) => h.status ?? 'no status')
                  .join(', ')}`,
          ],
          [
            'Server answer',
            `${o.http.status}, ${o.http.protocol === 'h2' ? 'HTTP/2' : (o.http.protocol ?? 'protocol not reported')}${o.http.server ? `, server ${o.http.server}` : ''}${o.http.h3Advertised ? '. HTTP/3 advertised, not tested.' : ''}`,
          ],
          [
            'Hosting',
            <>
              {o.hosting.organization ?? 'Organization not known'}
              {o.hosting.asn !== null && ` (AS${o.hosting.asn})`}.{' '}
              {o.hosting.location !== null ? (
                `${o.hosting.location}, approximate.`
              ) : (
                <Missing
                  what="Location not shown"
                  reason={o.hosting.missingReason ?? 'not known.'}
                />
              )}
            </>,
          ],
          [
            'Page',
            o.page.transferBytes === null ? (
              <Missing reason={o.page.missingReason ?? 'the page was not recorded.'} />
            ) : (
              <>
                <span className="mono">{formatBytes(o.page.transferBytes)}</span> over{' '}
                <span className="mono">{o.page.requestCount}</span> requests
                {o.page.loadMs !== null && (
                  <>
                    , loaded in <span className="mono">{formatDuration(o.page.loadMs)}</span>
                  </>
                )}{' '}
                (desktop, our browser).
                {o.page.thirdPartyDomains !== null &&
                  ` ${o.page.thirdPartyDomains} third-party domains.`}
                {o.page.blockedRequests !== null &&
                  o.page.blockedRequests > 0 &&
                  ` ${o.page.blockedRequests} requests refused by the scanner's safety rules.`}
              </>
            ),
          ],
          [
            'robots.txt',
            !o.robots.checked
              ? 'Not read.'
              : o.robots.wildcardDisallowsPath
                ? 'Asks all crawlers to stay away from this path. Reported only.'
                : 'Read; this path is allowed.',
          ],
        ]}
      />
      <div className="mt-4 flex flex-wrap items-start gap-4">
        {(['desktop', 'phone'] as const).map((name) => {
          const src = o.screenshots[name];
          return (
            <figure
              key={name}
              className={`m-0 ${name === 'desktop' ? 'max-w-[480px] flex-[3_1_320px]' : 'max-w-[150px] flex-[1_1_120px]'}`}
            >
              {src ? (
                <img
                  src={src}
                  alt={`The page on ${name === 'desktop' ? 'a desktop' : 'a phone'} after it loaded`}
                  className="block w-full border border-line"
                  loading="lazy"
                />
              ) : (
                <div
                  className={`flex items-center justify-center border border-line bg-panel p-2 text-center text-muted ${name === 'desktop' ? 'aspect-[16/10]' : 'aspect-[9/19]'}`}
                >
                  No {name} screenshot: {o.screenshots.missingReason ?? 'not taken.'}
                </div>
              )}
              <figcaption className="note mt-1">
                {name === 'desktop' ? 'Desktop, 1366 wide' : 'Phone, 390 wide'}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </>
  );
}

export function TechBody({ t }: { t: TechSection }) {
  const byCategory = new Map<string, TechSection['technologies']>();
  for (const tech of t.technologies) {
    byCategory.set(tech.category, [...(byCategory.get(tech.category) ?? []), tech]);
  }
  return (
    <>
      {t.basis === 'headers_only' && (
        <p className="mt-0">
          <Missing
            what="Page signals not read"
            reason={t.missingReason ?? 'the browser could not record the page.'}
          />{' '}
          Only headers and DNS were checked.
        </p>
      )}
      {t.technologies.length === 0 ? (
        <p className="m-0">None of the {t.ruleCount} detection rules matched.</p>
      ) : (
        <table className="tbl">
          <caption className="sr-only">Technologies found, by category</caption>
          <thead>
            <tr>
              <th scope="col" className="w-[22%]">
                Category
              </th>
              <th scope="col" className="w-[26%]">
                Technology
              </th>
              <th scope="col" className="w-[12%]">
                Version
              </th>
              <th scope="col" className="w-[10%]">
                Confidence
              </th>
              <th scope="col" className="w-[30%]">
                Why we think this
              </th>
            </tr>
          </thead>
          <tbody>
            {[...byCategory.entries()].flatMap(([category, list]) =>
              list.map((tech, i) => (
                <tr key={tech.id}>
                  <td className="text-muted">
                    {i === 0 ? category : <span className="sr-only">{category}</span>}
                  </td>
                  <th scope="row" className="font-medium">
                    {tech.name}
                  </th>
                  <td className="mono">
                    {tech.version ?? <span className="text-muted">not exposed</span>}
                  </td>
                  <td className="mono">{tech.confidence}%</td>
                  <td>
                    <details>
                      <summary className="cursor-pointer text-accent">
                        {plural(tech.evidence.length, 'signal', 'signals')}
                      </summary>
                      <ul className="mono m-0 mt-1 list-none p-0 break-all">
                        {tech.evidence.map((e, j) => (
                          <li key={j}>
                            <span className="text-muted">{e.type}</span> {e.detail}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      <p className="note mt-2 mb-0">
        {t.ruleCount} detection rules, version <span className="mono">{t.rulesetVersion}</span>.
      </p>
    </>
  );
}

function cruxCell(m: SpeedSection['crux']['lcp'], unit: 'ms' | ''): string {
  if (m === null) return 'not in the data';
  return unit === 'ms' ? formatDuration(m.p75) : m.p75.toFixed(2);
}

export function SpeedBody({ s }: { s: SpeedSection }) {
  const lh = s.lighthouse;
  const m = lh.metrics;
  const labRow = (name: string, v: number | null | undefined, unit: 'ms' | '') =>
    m === null || v === null || v === undefined ? (
      <Missing reason={lh.missingReason ?? 'not measured.'} />
    ) : (
      <span className="mono">{unit === 'ms' ? formatDuration(v) : v.toFixed(2)}</span>
    );
  const source = `Lighthouse, mobile, median of ${lh.runsCompleted} run${lh.runsCompleted === 1 ? '' : 's'}`;
  return (
    <>
      <table className="tbl">
        <caption className="sr-only">Speed measures and where each comes from</caption>
        <thead>
          <tr>
            <th scope="col" className="w-[34%]">
              Measure
            </th>
            <th scope="col" className="w-[28%]">
              Value
            </th>
            <th scope="col" className="w-[38%]">
              Source
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Lighthouse performance score</th>
            <td>
              {lh.score === null ? (
                <Missing reason={lh.missingReason ?? 'not measured.'} />
              ) : (
                <span className="mono">
                  {Math.round(lh.score)} of 100
                  {lh.range && ` (runs ${Math.round(lh.range.min)} to ${Math.round(lh.range.max)})`}
                </span>
              )}
            </td>
            <td className="text-muted">{source}</td>
          </tr>
          <tr>
            <th scope="row">Largest contentful paint</th>
            <td>{labRow('lcp', m?.lcpMs, 'ms')}</td>
            <td className="text-muted">{source}</td>
          </tr>
          <tr>
            <th scope="row">Total blocking time</th>
            <td>{labRow('tbt', m?.tbtMs, 'ms')}</td>
            <td className="text-muted">{source}</td>
          </tr>
          <tr>
            <th scope="row">Layout shift</th>
            <td>{labRow('cls', m?.cls, '')}</td>
            <td className="text-muted">{source}</td>
          </tr>
          <tr>
            <th scope="row">Real-user LCP, INP, CLS (p75)</th>
            <td>
              {s.crux.missingReason !== null ? (
                <Missing what="Not available" reason={s.crux.missingReason} />
              ) : (
                <span className="mono">
                  {cruxCell(s.crux.lcp, 'ms')}, {cruxCell(s.crux.inp, 'ms')},{' '}
                  {cruxCell(s.crux.cls, '')}
                </span>
              )}
            </td>
            <td className="text-muted">
              Chrome UX Report, last 28 days
              {s.crux.level === 'origin'
                ? ', whole site'
                : s.crux.level === 'url'
                  ? ', this page'
                  : ''}
            </td>
          </tr>
          <tr>
            <th scope="row">Page weight</th>
            <td className="mono">
              {formatBytes(s.weight.totalBytes)}, {s.weight.requests} requests
            </td>
            <td className="text-muted">Our browser, desktop, one load</td>
          </tr>
          <tr>
            <th scope="row">Third-party share of the weight</th>
            <td className="mono">{formatBytes(s.weight.byParty.third)}</td>
            <td className="text-muted">Our browser, same load</td>
          </tr>
          <tr>
            <th scope="row">Unused JavaScript</th>
            <td className="mono">
              {formatBytes(s.unused.js.unusedBytes)} of {formatBytes(s.unused.js.totalBytes)}
            </td>
            <td className="text-muted">Chrome code coverage, same load</td>
          </tr>
        </tbody>
      </table>
      {lh.opportunities.length > 0 && (
        <>
          <h3 className="mt-5 mb-1 text-sm">What Lighthouse suggests</h3>
          <ul className="m-0 pl-5">
            {lh.opportunities.map((o) => (
              <li key={o.id}>
                {o.title}
                {o.savingsMs !== null && (
                  <span className="mono text-muted"> about {formatDuration(o.savingsMs)}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 id="requests" className="mt-6 mb-0 scroll-mt-4 text-sm">
        Requests <span className="font-normal text-muted">{s.weight.requests}, in load order</span>
      </h3>
      <Waterfall waterfall={s.waterfall} />
    </>
  );
}

const STATUS_MARK = { pass: '■', weak: '◧', missing: '□' } as const;
const STATUS_WORD = { pass: 'Pass', weak: 'Weak', missing: 'Missing' } as const;

function Status({ status }: { status: 'pass' | 'weak' | 'missing' }) {
  return (
    <>
      <span aria-hidden="true">{STATUS_MARK[status]} </span>
      {STATUS_WORD[status]}
    </>
  );
}

export function SecurityBody({ s }: { s: SecuritySection }) {
  const cert = s.https.certificate;
  return (
    <>
      <table className="tbl">
        <caption className="sr-only">Security checks</caption>
        <thead>
          <tr>
            <th scope="col" className="w-[30%]">
              Check
            </th>
            <th scope="col" className="w-[12%]">
              Result
            </th>
            <th scope="col" className="w-[58%]">
              What we saw
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">HTTPS and certificate</th>
            <td>
              {s.https.missingReason !== null ? (
                'Not checked'
              ) : (
                <Status
                  status={s.https.pageIsHttps && cert?.valid !== false ? 'pass' : 'missing'}
                />
              )}
            </td>
            <td>
              {s.https.missingReason !== null ? (
                <Missing reason={s.https.missingReason} />
              ) : cert === null ? (
                'The page is not served over HTTPS.'
              ) : (
                <>
                  {cert.valid ? 'Valid' : `Not valid: ${cert.problem ?? 'could not be verified'}`},
                  issued by {cert.issuer ?? 'an unnamed issuer'}
                  {cert.daysToExpiry !== null && `, ${cert.daysToExpiry} days left`}.{' '}
                  {s.https.httpRedirect === 'redirects'
                    ? 'http:// redirects to https://.'
                    : s.https.httpRedirect === 'no_redirect'
                      ? 'http:// answers without redirecting.'
                      : s.https.httpRedirect === 'not_served'
                        ? 'http:// does not answer.'
                        : 'The http:// address could not be checked.'}
                </>
              )}
            </td>
          </tr>
          {s.headers.map((h) => (
            <tr key={h.name}>
              <th scope="row">{h.name}</th>
              <td>
                <Status status={h.status} />
              </td>
              <td>
                {h.value !== null && (
                  <span className="mono block break-all text-[13px]">{h.value}</span>
                )}
                <span className={h.value !== null ? 'text-muted' : ''}>{h.reason}</span>
              </td>
            </tr>
          ))}
          <tr>
            <th scope="row">Cookies</th>
            <td>
              {s.cookies.count === null ? (
                'Not checked'
              ) : (
                <Status
                  status={
                    s.cookies.list.some((c) => c.party === 'first' && !c.secure) ? 'weak' : 'pass'
                  }
                />
              )}
            </td>
            <td>
              {s.cookies.count === null ? (
                <Missing reason={s.cookies.missingReason ?? 'the page was not recorded.'} />
              ) : (
                `${s.cookies.count} set before any interaction: ${s.cookies.firstParty} first party, ${s.cookies.thirdParty} third party. ${s.cookies.list.filter((c) => c.party === 'first' && !c.secure).length} first-party without Secure. Values are never read.`
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">Mixed content</th>
            <td>
              {s.mixedContent.count === null ? (
                'Not checked'
              ) : (
                <Status status={s.mixedContent.count > 0 ? 'missing' : 'pass'} />
              )}
            </td>
            <td>
              {s.mixedContent.count === null ? (
                <Missing reason={s.mixedContent.missingReason ?? 'the page was not recorded.'} />
              ) : s.mixedContent.count === 0 ? (
                'No plain http requests from the page.'
              ) : (
                `${plural(s.mixedContent.count, 'plain http request', 'plain http requests')}.`
              )}
            </td>
          </tr>
          {(['spf', 'dmarc'] as const).map((k) => {
            const r = s.email[k];
            return (
              <tr key={k}>
                <th scope="row">{k.toUpperCase()} (email, not scored)</th>
                <td>{r === null ? 'Not checked' : <Status status={r.status} />}</td>
                <td>
                  {r === null ? (
                    <Missing reason={s.email.missingReason ?? 'DNS could not be read.'} />
                  ) : (
                    <>
                      {r.value !== null && (
                        <span className="mono block break-all text-[13px]">{r.value}</span>
                      )}
                      <span className={r.value !== null ? 'text-muted' : ''}>{r.reason}</span>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {s.blocked.message !== null && <p className="note mt-2 mb-0">{s.blocked.message}</p>}
      <p className="note mt-2 mb-0">
        Permissions-Policy, Cross-Origin-Opener-Policy, SPF and DMARC are reported but earn no
        points. <a href="/methodology#security">How the points work</a>
      </p>
    </>
  );
}

const COUNTRY = new Intl.DisplayNames(['en'], { type: 'region' });

export function PrivacyBody({ s }: { s: SecuritySection }) {
  const map = s.privacyMap;
  const countries = new Map<string, number>();
  const cdns = new Map<string, number>();
  let noAddress = 0;
  let locatedNoCountry = 0;
  for (const h of map.hosts) {
    if (h.edge === 'cdn')
      cdns.set(h.cdn ?? 'unnamed CDN', (cdns.get(h.cdn ?? 'unnamed CDN') ?? 0) + 1);
    else if (h.location?.country)
      countries.set(h.location.country, (countries.get(h.location.country) ?? 0) + 1);
    else if (h.ip === null) noAddress++;
    else locatedNoCountry++;
  }
  const byCount = <K,>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  const located = byCount(countries);
  const companies = s.thirdParties.companies;

  return (
    <>
      <h3 className="mt-0 mb-1 text-sm">Where the third-party hosts are</h3>
      {map.missingReason !== null ? (
        <p className="m-0">
          <Missing reason={map.missingReason} />
        </p>
      ) : (
        <>
          <p className="mt-0 mb-2">{map.title}</p>
          <table className="tbl">
            <caption className="sr-only">
              Third-party hosts by how precisely they can be placed
            </caption>
            <thead>
              <tr>
                <th scope="col" className="w-[32%]">
                  How precisely we can place it
                </th>
                <th scope="col" className="w-[10%]">
                  Hosts
                </th>
                <th scope="col" className="w-[58%]">
                  Where
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Not at all: behind a CDN</th>
                <td className="mono">{map.cdn}</td>
                <td>
                  {byCount(cdns)
                    .map(([n, c]) => `${n} ${c}`)
                    .join(', ')}
                  {map.cdn > 0 &&
                    ". The address is the CDN edge nearest our scanner, not the company's server."}
                </td>
              </tr>
              <tr>
                <th scope="row">Not at all: no address</th>
                <td className="mono">{noAddress + locatedNoCountry}</td>
                <td>
                  {noAddress > 0 &&
                    'The request failed or was cancelled before an address was recorded. '}
                  {locatedNoCountry > 0 &&
                    `${locatedNoCountry} had an address the location database does not know.`}
                </td>
              </tr>
              <tr>
                <th scope="row">Country, approximate</th>
                <td className="mono">{located.reduce((a, [, c]) => a + c, 0)}</td>
                <td>
                  {located.map(([cc, c]) => `${COUNTRY.of(cc) ?? cc} ${c}`).join(', ') || 'None'}
                </td>
              </tr>
              <tr>
                <th scope="row">City or closer</th>
                <td className="mono">0</td>
                <td>
                  Never shown. The location databases are city level at best and often hundreds of
                  kilometres off.
                </td>
              </tr>
            </tbody>
          </table>
          <details className="mt-2">
            <summary className="cursor-pointer text-accent">All {map.hosts.length} hosts</summary>
            <table className="tbl mt-2">
              <caption className="sr-only">Every third-party host</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-[38%]">
                    Host
                  </th>
                  <th scope="col" className="w-[26%]">
                    Company
                  </th>
                  <th scope="col" className="w-[36%]">
                    Location
                  </th>
                </tr>
              </thead>
              <tbody>
                {map.hosts.map((h) => (
                  <tr key={h.host}>
                    <th scope="row" className="mono break-all text-[13px]">
                      {h.host}
                    </th>
                    <td>{h.company ?? <span className="text-muted">not known</span>}</td>
                    <td>
                      {h.edge === 'cdn'
                        ? `Unknown: CDN (${h.cdn ?? 'unnamed'})`
                        : h.location?.country
                          ? `${COUNTRY.of(h.location.country) ?? h.location.country}, approximate`
                          : h.ip === null
                            ? 'Unknown: no address recorded'
                            : 'Unknown: not in the location database'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}

      <h3 className="mt-6 mb-1 text-sm">Companies contacted before any interaction</h3>
      {s.thirdParties.missingReason !== null ? (
        <p className="m-0">
          <Missing reason={s.thirdParties.missingReason} />
        </p>
      ) : (
        <table className="tbl">
          <caption className="sr-only">{companies.length} third-party companies</caption>
          <thead>
            <tr>
              <th scope="col" className="w-[34%]">
                Company
              </th>
              <th scope="col" className="w-[18%]">
                Category
              </th>
              <th scope="col" className="w-[12%]">
                Requests
              </th>
              <th scope="col" className="w-[36%]">
                Hosts
              </th>
            </tr>
          </thead>
          <tbody>
            {[...companies]
              .sort(
                (a, b) =>
                  rankCategory(a.category) - rankCategory(b.category) ||
                  a.name.localeCompare(b.name),
              )
              .map((c) => (
                <tr key={c.name}>
                  <th scope="row">{c.name}</th>
                  <td>{c.category}</td>
                  <td className="mono">{c.requests}</td>
                  <td className="mono break-all text-[13px]">{c.hosts.join(', ')}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      <p className="note mt-2 mb-0">
        Locations from DB-IP Lite (CC BY 4.0), approximate. Companies and categories from
        third-party-web (MIT).
      </p>
    </>
  );
}

function rankCategory(c: string): number {
  return c === 'advertising' ? 0 : c === 'analytics' ? 1 : 2;
}

export function failText(r: FailReason): string {
  return failSentence(r);
}
