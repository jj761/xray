// Blocked-by-site detection (PLAN.md section 7.3).
//
// A site "blocks automated visitors" when it answers 403, 429 or 503 AND the answer carries a
// known bot-challenge signature. A bare 403 or 503 is not enough: plenty of sites return those
// for ordinary reasons (maintenance, a forbidden path), and calling that "blocked" would be a
// false claim. Each signature names the vendor and the exact thing that matched.

export interface BlockInput {
  status: number;
  /** Lowercased header names. */
  headers: Record<string, string | string[] | undefined>;
  /** Names of cookies the response set (values are never needed). */
  cookieNames: readonly string[];
  /** Start of the body or the visible page text. Only the first 16 KB is examined. */
  text: string;
}

export interface BlockVerdict {
  vendor: string;
  evidence: string;
}

const CHALLENGE_STATUSES = new Set([403, 429, 503]);
const AWS_WAF_STATUSES = new Set([202, 405]);
const TEXT_LIMIT = 16 * 1024;

const header = (h: BlockInput['headers'], name: string): string | undefined => {
  const v = h[name];
  return Array.isArray(v) ? v.join(', ') : v;
};

interface Signature {
  vendor: string;
  match: (input: BlockInput, text: string) => string | undefined;
}

// Order matters only for which evidence is reported when several match; the most explicit
// signals (a header the vendor sets on purpose) come first.
const SIGNATURES: Signature[] = [
  {
    vendor: 'Cloudflare',
    match: (i, text) => {
      const mitigated = header(i.headers, 'cf-mitigated');
      if (mitigated !== undefined && /challenge/i.test(mitigated)) {
        return `header cf-mitigated: ${mitigated}`;
      }
      const server = header(i.headers, 'server') ?? '';
      if (/cloudflare/i.test(server)) {
        if (/<title>\s*just a moment/i.test(text)) return 'Cloudflare challenge page title';
        if (/challenge-platform|cf-chl-|cf_chl_/i.test(text)) return 'Cloudflare challenge script';
        if (/attention required!?\s*\|\s*cloudflare/i.test(text)) return 'Cloudflare block page';
      }
      return undefined;
    },
  },
  {
    vendor: 'AWS WAF',
    match: (i) => {
      const action = header(i.headers, 'x-amzn-waf-action');
      return action !== undefined ? `header x-amzn-waf-action: ${action}` : undefined;
    },
  },
  {
    vendor: 'DataDome',
    match: (i, text) => {
      if (header(i.headers, 'x-datadome') !== undefined) return 'header x-datadome';
      if (header(i.headers, 'x-dd-b') !== undefined) return 'header x-dd-b';
      if (/captcha-delivery\.com/i.test(text)) return 'DataDome captcha script';
      if (i.cookieNames.some((n) => n.toLowerCase() === 'datadome')) return 'cookie datadome';
      return undefined;
    },
  },
  {
    vendor: 'PerimeterX',
    match: (i, text) => {
      if (/px-captcha|_pxCaptcha|perimeterx/i.test(text)) return 'PerimeterX captcha markup';
      const px = i.cookieNames.find((n) => /^_px(3|hd|vid|de)?$/i.test(n));
      return px !== undefined ? `cookie ${px}` : undefined;
    },
  },
  {
    vendor: 'Imperva',
    match: (i, text) => {
      if (header(i.headers, 'x-iinfo') !== undefined) return 'header x-iinfo';
      if (/incapsula incident id|_Incapsula_Resource/i.test(text)) return 'Incapsula block page';
      const c = i.cookieNames.find((n) => /^(incap_ses_|visid_incap_)/i.test(n));
      return c !== undefined ? `cookie ${c}` : undefined;
    },
  },
  {
    vendor: 'Akamai',
    match: (i, text) => {
      // Akamai's edge says who it is in the server header, or only in akamai-* headers (seen on
      // denial pages that carry no server header at all).
      const server = header(i.headers, 'server') ?? '';
      const akamaiHeader = Object.keys(i.headers).some((k) => /^(x-)?akamai-/i.test(k));
      if (!/akamai/i.test(server) && !akamaiHeader) return undefined;
      if (/access denied/i.test(text) && /reference\s*(&#32;)?\s*(#|&#35;)/i.test(text)) {
        return 'Akamai access denied page';
      }
      if (/errors(\.|&#46;)edgesuite(\.|&#46;)net/i.test(text)) return 'Akamai error reference';
      return undefined;
    },
  },
];

/** Returns the vendor and evidence when the response is a bot challenge, otherwise null. */
export function detectBlockedBySite(input: BlockInput): BlockVerdict | null {
  // AWS WAF answers its silent challenge with 202 and its CAPTCHA with 405, and says so in a
  // header of its own, so those two statuses count only with that header.
  if (AWS_WAF_STATUSES.has(input.status)) {
    const action = header(input.headers, 'x-amzn-waf-action');
    return action !== undefined && /^(challenge|captcha)$/i.test(action.trim())
      ? { vendor: 'AWS WAF', evidence: `${input.status}, header x-amzn-waf-action: ${action}` }
      : null;
  }
  if (!CHALLENGE_STATUSES.has(input.status)) return null;
  const text = input.text.slice(0, TEXT_LIMIT);
  for (const sig of SIGNATURES) {
    const evidence = sig.match(input, text);
    if (evidence !== undefined)
      return { vendor: sig.vendor, evidence: `${input.status}, ${evidence}` };
  }
  return null;
}
