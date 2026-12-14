import { type Grade, GRADES } from './grade.js';

// Security grade (PLAN.md section 12.4). The constants below are the only place the numbers
// live: docs/scoring.md repeats them in tables, and a test checks that both agree (H1).

/** Points for each check. They add up to 100. */
export const SECURITY_POINTS = {
  https: 25,
  hsts: 15,
  csp: 15,
  cspScriptsStrict: 5,
  noSniff: 10,
  clickjacking: 10,
  referrerPolicy: 5,
  secureCookies: 10,
  noMixedContent: 5,
} as const;

export type SecurityCheck = keyof typeof SECURITY_POINTS;

/** What each check is called in explanations and in docs/scoring.md. */
export const SECURITY_CHECK_LABELS: Readonly<Record<SecurityCheck, string>> = {
  https: 'HTTPS with a valid certificate and a redirect from HTTP',
  hsts: 'HSTS with max-age of at least 15552000 seconds (180 days)',
  csp: 'Content-Security-Policy',
  cspScriptsStrict: "Content-Security-Policy without 'unsafe-inline' for scripts",
  noSniff: 'X-Content-Type-Options: nosniff',
  clickjacking: 'Clickjacking protection (X-Frame-Options or CSP frame-ancestors)',
  referrerPolicy: 'Referrer-Policy',
  secureCookies: 'All first-party cookies Secure',
  noMixedContent: 'No mixed content',
};

/** Short names for the "Missing:" list. */
export const SECURITY_CHECK_SHORT: Readonly<Record<SecurityCheck, string>> = {
  https: 'HTTPS',
  hsts: 'HSTS',
  csp: 'CSP',
  cspScriptsStrict: "CSP without 'unsafe-inline'",
  noSniff: 'nosniff',
  clickjacking: 'clickjacking protection',
  referrerPolicy: 'Referrer-Policy',
  secureCookies: 'Secure cookies',
  noMixedContent: 'no mixed content',
};

export const HSTS_MIN_MAX_AGE = 15_552_000;

/** Lowest share of points (0 to 100) for each grade. Below the last one is F. */
export const SECURITY_POINTS_MIN: Readonly<Record<Exclude<Grade, 'F'>, number>> = {
  A: 85,
  B: 70,
  C: 50,
  D: 30,
};

/** true: passed, false: failed, null: could not be measured (for example the browser failed). */
export type SecurityChecks = Record<SecurityCheck, boolean | null>;

export interface SecurityGrade {
  grade: Grade;
  /** Points earned and the most that could be earned from the checks that were measured. */
  points: number;
  outOf: number;
  explanation: string;
}

function gradeFor(percent: number): Grade {
  for (const g of GRADES) {
    if (g === 'F') return 'F';
    if (percent >= SECURITY_POINTS_MIN[g]) return g;
  }
  return 'F';
}

const CHECKS = Object.keys(SECURITY_POINTS) as SecurityCheck[];

export function securityGrade(
  checks: SecurityChecks,
  invalidCertificate: string | null,
): SecurityGrade {
  let points = 0;
  let outOf = 0;
  const missing: string[] = [];
  const unmeasured: string[] = [];
  for (const check of CHECKS) {
    const result = checks[check];
    if (result === null) {
      unmeasured.push(SECURITY_CHECK_SHORT[check]);
      continue;
    }
    outOf += SECURITY_POINTS[check];
    if (result) points += SECURITY_POINTS[check];
    else missing.push(SECURITY_CHECK_SHORT[check]);
  }
  if (invalidCertificate !== null) {
    return {
      grade: 'F',
      points,
      outOf,
      explanation: `F: the certificate is not valid (${invalidCertificate}), which is an automatic F.`,
    };
  }
  const percent = outOf === 0 ? 0 : Math.round((points / outOf) * 100);
  const grade = gradeFor(percent);
  const parts = [
    outOf === 100
      ? `${points} of 100 points.`
      : `${points} of ${outOf} measured points (${percent} of 100).`,
  ];
  if (missing.length > 0) parts.push(`Missing: ${missing.join(', ')}.`);
  if (unmeasured.length > 0) parts.push(`Not measured: ${unmeasured.join(', ')}.`);
  return { grade, points, outOf, explanation: `${grade}: ${parts.join(' ')}` };
}
