// The findings list: what stands out in a report, most serious first, each with why it matters
// and the evidence it rests on. Built only from the section data; nothing here is scored again.

import { SECURITY_POINTS } from '@openhood/scoring';
import type { FailReason } from '@openhood/shared';
import { dataOf, type ReportView } from './report.js';
import { timelineOf, type TrackerMark } from './timeline.js';
import { formatBytes, plural } from './format.js';

export type FindingResult = 'fails' | 'weak' | 'missing' | 'not_run' | 'no_data';

export type Evidence =
  | { kind: 'trackers'; marks: TrackerMark[]; unplaced: string[]; others: number }
  | { kind: 'line'; text: string; mark: string | null }
  | { kind: 'list'; items: string[] }
  | { kind: 'text'; text: string };

export interface Finding {
  id: string;
  result: FindingResult;
  title: string;
  section: 'Privacy' | 'Security' | 'Speed' | 'Overview';
  /** Effect on the grade: "grade F", "15 points", "no grade", "not scored". */
  effect: string;
  why: string;
  evidence: Evidence;
  /** Sort key: lower is more serious. */
  rank: number;
}

export const RESULT_WORD: Record<FindingResult, string> = {
  fails: 'Fails',
  weak: 'Weak',
  missing: 'Missing',
  not_run: 'Not run',
  no_data: 'No data',
};

/** Text marks for results, so they never depend on colour. Hidden from screen readers. */
export const RESULT_MARK: Record<FindingResult, string> = {
  fails: '□',
  weak: '◧',
  missing: '□',
  not_run: '?',
  no_data: '?',
};

const pts = (n: number) => `${n} point${n === 1 ? '' : 's'} lost`;

interface HeaderRule {
  check: keyof typeof SECURITY_POINTS | null;
  weak: string;
  missing: string;
  why: string;
}

/** What a weak or missing header means, and which scored check it belongs to. */
const HEADER_RULES: Record<string, HeaderRule> = {
  'Strict-Transport-Security': {
    check: 'hsts',
    weak: 'HTTPS is enforced for too short a time',
    missing: 'HTTPS is not enforced by the browser (no HSTS)',
    why: 'Without a long HSTS rule, a visit can start over plain HTTP, where it can be read or changed.',
  },
  'Content-Security-Policy': {
    check: 'cspScriptsStrict',
    weak: 'The content security policy lets inline scripts run',
    missing: 'No content security policy',
    why: 'A policy limits which scripts may run, so an injected script is refused.',
  },
  'X-Content-Type-Options': {
    check: 'noSniff',
    weak: 'X-Content-Type-Options has no effect',
    missing: 'Browsers may guess file types (no nosniff)',
    why: 'Without nosniff, a browser may run a file as a script even when the server says it is not one.',
  },
  'X-Frame-Options': {
    check: 'clickjacking',
    weak: 'Framing protection is weak',
    missing: 'Other sites can show this page in a frame',
    why: 'A framed page can be overlaid to trick visitors into clicking things (clickjacking).',
  },
  'Referrer-Policy': {
    check: 'referrerPolicy',
    weak: 'The referrer policy sends full addresses to other sites',
    missing: 'No referrer policy',
    why: 'The policy decides how much of the page address other sites see when a visitor follows a link.',
  },
  'Permissions-Policy': {
    check: null,
    weak: 'Permissions-Policy is weak',
    missing: 'No Permissions-Policy',
    why: 'It limits which browser features, such as the camera, embedded content may use.',
  },
  'Cross-Origin-Opener-Policy': {
    check: null,
    weak: 'Cross-Origin-Opener-Policy is weak',
    missing: 'No Cross-Origin-Opener-Policy',
    why: 'It stops other windows from keeping a reference to this page.',
  },
};

export function findingsOf(view: ReportView, failText: (r: FailReason) => string): Finding[] {
  const out: Finding[] = [];
  const overview = dataOf(view.overview);
  const security = dataOf(view.security);
  const speed = dataOf(view.speed);

  // Sections that did not run at all.
  for (const [key, label] of [
    ['security', 'Security'],
    ['speed', 'Speed'],
  ] as const) {
    const s = view[key];
    if (s.state === 'failed') {
      out.push({
        id: `${key}-failed`,
        result: 'not_run',
        title: `${label} checks did not run`,
        section: label,
        effect: 'no grade',
        why: failText(s.reason),
        evidence: { kind: 'text', text: failText(s.reason) },
        rank: 30,
      });
    }
  }

  if (overview?.blockedBySite) {
    out.push({
      id: 'blocked-by-site',
      result: 'missing',
      title: `The site answered with a ${overview.blockedBySite.vendor} bot check`,
      section: 'Overview',
      effect: 'partial report',
      why: 'Only what could be read without the browser is in this report.',
      evidence: { kind: 'line', text: overview.blockedBySite.evidence, mark: null },
      rank: 5,
    });
  }

  if (security) {
    const privacy = security.grades.privacy;
    if (privacy.trackers !== null && privacy.trackers > 0 && privacy.grade !== null) {
      const t = speed ? timelineOf(speed, security, null) : null;
      const others = security.thirdParties.companies.length - privacy.trackers;
      out.push({
        id: 'trackers',
        result: privacy.grade === 'D' || privacy.grade === 'F' ? 'fails' : 'weak',
        title: `${plural(privacy.trackers, 'ad or analytics company was', 'ad and analytics companies were')} contacted before any click`,
        section: 'Privacy',
        effect: `grade ${privacy.grade}`,
        why: 'These requests ran while the page loaded, before a visitor could accept or refuse anything. Each company can set or read its own identifiers.',
        evidence: {
          kind: 'trackers',
          marks: t?.trackers ?? [],
          unplaced: t?.unplaced ?? [],
          others: Math.max(0, others),
        },
        rank: privacy.grade === 'F' ? 0 : privacy.grade === 'D' ? 2 : 12,
      });
    }

    const cert = security.https.certificate;
    if (cert && !cert.valid) {
      out.push({
        id: 'cert',
        result: 'fails',
        title: 'The certificate is not valid',
        section: 'Security',
        effect: 'grade F',
        why: 'Browsers show a warning page, and the connection cannot be trusted.',
        evidence: { kind: 'text', text: cert.problem ?? 'The certificate could not be verified.' },
        rank: 1,
      });
    }
    if (!security.https.pageIsHttps) {
      out.push({
        id: 'no-https',
        result: 'fails',
        title: 'The page is not served over HTTPS',
        section: 'Security',
        effect: pts(SECURITY_POINTS.https),
        why: 'Anything on the network path can read or change the page.',
        evidence: { kind: 'line', text: overview?.finalUrl ?? '', mark: 'http://' },
        rank: 3,
      });
    } else if (security.https.httpRedirect === 'no_redirect') {
      out.push({
        id: 'no-redirect',
        result: 'weak',
        title: 'The http:// address does not redirect to https://',
        section: 'Security',
        effect: pts(SECURITY_POINTS.https),
        why: 'Visitors who type the address without https stay on an unencrypted page.',
        evidence: { kind: 'text', text: 'The http:// address answered without redirecting.' },
        rank: 10 - SECURITY_POINTS.https / 100,
      });
    }

    for (const h of security.headers) {
      if (h.status === 'pass') continue;
      const rule = HEADER_RULES[h.name];
      const check = rule?.check ?? null;
      let lost = check === null ? 0 : SECURITY_POINTS[check];
      // A missing policy loses both the policy points and the script rule points.
      if (h.name === 'Content-Security-Policy' && h.status === 'missing') {
        lost = SECURITY_POINTS.csp + SECURITY_POINTS.cspScriptsStrict;
      }
      const scored = lost > 0;
      out.push({
        id: `header-${h.name}`,
        result: h.status,
        title: rule ? (h.status === 'weak' ? rule.weak : rule.missing) : `${h.name} is ${h.status}`,
        section: 'Security',
        effect: scored ? pts(lost) : 'not scored',
        why: `${h.reason} ${rule?.why ?? ''}`.trim(),
        evidence: {
          kind: 'line',
          text: `${h.name.toLowerCase()}: ${h.value ?? '(not sent)'}`,
          mark: weakPart(h.name, h.value),
        },
        rank: scored ? 10 - lost / 100 : 40,
      });
    }

    const insecure = security.cookies.list.filter((c) => c.party === 'first' && !c.secure);
    if (insecure.length > 0) {
      out.push({
        id: 'cookies',
        result: 'weak',
        title: `${insecure.length} of ${security.cookies.firstParty ?? insecure.length} first-party cookies are sent without Secure`,
        section: 'Security',
        effect: pts(SECURITY_POINTS.secureCookies),
        why: 'A cookie without Secure can travel over plain HTTP, where it can be read.',
        evidence: { kind: 'list', items: insecure.map((c) => `${c.name}  (${c.domain})`) },
        rank: 10 - SECURITY_POINTS.secureCookies / 100,
      });
    }

    if (security.mixedContent.count !== null && security.mixedContent.count > 0) {
      out.push({
        id: 'mixed',
        result: 'fails',
        title: `${plural(security.mixedContent.count, 'request goes', 'requests go')} over plain http from an https page`,
        section: 'Security',
        effect: pts(SECURITY_POINTS.noMixedContent),
        why: 'Those files can be read or replaced on the way.',
        evidence: { kind: 'list', items: security.mixedContent.urls },
        rank: 4,
      });
    }

    const dmarc = security.email.dmarc;
    if (dmarc && dmarc.status !== 'pass') {
      out.push({
        id: 'dmarc',
        result: dmarc.status,
        title:
          dmarc.status === 'missing'
            ? 'No DMARC record for email from this domain'
            : `DMARC only asks for reports (p=${dmarc.policy ?? 'none'})`,
        section: 'Security',
        effect: 'not scored',
        why: dmarc.reason,
        evidence: {
          kind: 'line',
          text: dmarc.value ?? '(no record)',
          mark: dmarc.policy === 'none' ? 'p=none' : null,
        },
        rank: 41,
      });
    }
  }

  if (speed) {
    const lh = speed.lighthouse;
    if (lh.runsCompleted === 0 && lh.missingReason !== null) {
      out.push({
        id: 'lighthouse',
        result: 'not_run',
        title: 'Lighthouse did not finish, so speed has no grade',
        section: 'Speed',
        effect: 'no grade',
        why: `${lh.missingReason} The request timing comes from our own browser load and is complete.`,
        evidence: { kind: 'text', text: lh.missingReason },
        rank: 20,
      });
    }
    if (speed.crux.missingReason !== null) {
      out.push({
        id: 'crux',
        result: 'no_data',
        title: 'No real-user data in the Chrome UX Report',
        section: 'Speed',
        effect: 'not used',
        why: `${speed.crux.missingReason} The grade then comes from Lighthouse alone.`,
        evidence: { kind: 'text', text: speed.crux.missingReason },
        rank: 25,
      });
    }
    const js = speed.unused.js;
    if (js.totalBytes > 0 && js.unusedBytes / js.totalBytes >= 0.5 && js.unusedBytes >= 100_000) {
      out.push({
        id: 'unused-js',
        result: 'weak',
        title: `${formatBytes(js.unusedBytes)} of ${formatBytes(js.totalBytes)} JavaScript never ran`,
        section: 'Speed',
        effect: 'not scored',
        why: 'Code that is downloaded and parsed but not used slows the page, most on phones.',
        evidence: {
          kind: 'list',
          items: js.files.map((f) => `${f.url}  ${f.unusedPercent}% unused`),
        },
        rank: 42,
      });
    }
  }

  return out.sort((a, b) => a.rank - b.rank);
}

/** The part of a header value that makes it weak, to underline in the evidence. */
function weakPart(name: string, value: string | null): string | null {
  if (value === null) return null;
  if (name === 'Strict-Transport-Security') return /max-age=\d+/i.exec(value)?.[0] ?? null;
  if (name === 'Content-Security-Policy')
    return value.includes("'unsafe-inline'") ? "'unsafe-inline'" : null;
  if (name === 'Referrer-Policy')
    return /unsafe-url|no-referrer-when-downgrade/i.exec(value)?.[0] ?? null;
  return null;
}
