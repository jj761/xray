// A made-up report used to develop and test the interface (it is labelled "Sample data" wherever
// it appears). It is built to be difficult: a very long address, 140 requests, 60 third-party
// companies, a Speed section whose Lighthouse runs did not finish, no real-user data, and a site
// behind a CDN edge whose location cannot be known. A unit test checks it against the schemas.

import type {
  OverviewSection,
  Report,
  SecuritySection,
  SpeedSection,
  TechSection,
} from '@openhood/shared';

import { SAMPLE_ID } from './id.js';

const SITE = 'www.harbourline-outfitters.example';
const CDN = 'cdn.harbourline-outfitters.example';
const FINAL_URL = `https://${SITE}/collections/womens/outerwear/waterproof-shell-jackets?colour=storm-grey&size=m&utm_source=newsletter&utm_medium=email&utm_campaign=autumn-clearance-2026-week-3&ref=hp_carousel_slot_4&sessionHint=7f3c9e21b0`;

type Row = SpeedSection['waterfall']['rows'][number];

function row(
  url: string,
  type: Row['type'],
  startMs: number,
  phases: [number, number, number, number, number],
  thirdParty: boolean,
  transferBytes: number,
): Row {
  const [dnsMs, connectMs, tlsMs, waitMs, downloadMs] = phases;
  return {
    url,
    type,
    status: 200,
    thirdParty,
    startMs,
    dnsMs,
    connectMs,
    tlsMs,
    waitMs,
    downloadMs,
    transferBytes,
    failed: false,
  };
}

/** Advertising and analytics companies with their first request, in load order. */
const TRACKERS: Array<{
  name: string;
  category: 'advertising' | 'analytics';
  host: string;
  path: string;
  at: number;
  requests: number;
}> = [
  {
    name: 'Facebook',
    category: 'advertising',
    host: 'connect.facebook.net',
    path: '/en_US/fbevents.js',
    at: 700,
    requests: 3,
  },
  {
    name: 'Hotjar',
    category: 'analytics',
    host: 'static.hotjar.com',
    path: '/c/hotjar-3318204.js',
    at: 760,
    requests: 4,
  },
  {
    name: 'Google Analytics',
    category: 'analytics',
    host: 'www.google-analytics.com',
    path: '/g/collect',
    at: 980,
    requests: 5,
  },
  {
    name: 'Criteo',
    category: 'advertising',
    host: 'static.criteo.net',
    path: '/js/ld/publishertag.js',
    at: 1120,
    requests: 6,
  },
  {
    name: 'Pinterest Ads',
    category: 'advertising',
    host: 's.pinimg.com',
    path: '/ct/core.js',
    at: 1300,
    requests: 2,
  },
  {
    name: 'TikTok',
    category: 'advertising',
    host: 'analytics.tiktok.com',
    path: '/i18n/pixel/events.js',
    at: 1450,
    requests: 3,
  },
  {
    name: 'Klaviyo',
    category: 'analytics',
    host: 'static.klaviyo.com',
    path: '/onsite/js/klaviyo.js',
    at: 1750,
    requests: 2,
  },
  {
    name: 'Microsoft Clarity',
    category: 'analytics',
    host: 'www.clarity.ms',
    path: '/tag/k8w2',
    at: 2100,
    requests: 2,
  },
  {
    name: 'Taboola',
    category: 'advertising',
    host: 'cdn.taboola.com',
    path: '/libtrc/harbourline/loader.js',
    at: 2300,
    requests: 4,
  },
  {
    name: 'Google/Doubleclick Ads',
    category: 'advertising',
    host: 'td.doubleclick.net',
    path: '/td/rul/954201833',
    at: 2600,
    requests: 6,
  },
  {
    name: 'Amazon Ads',
    category: 'advertising',
    host: 'aax-eu.amazon-adsystem.com',
    path: '/e/dtb/bid',
    at: 2870,
    requests: 2,
  },
  {
    name: 'Bing Ads',
    category: 'advertising',
    host: 'bat.bing.com',
    path: '/bat.js',
    at: 3080,
    requests: 1,
  },
  {
    name: 'Rakuten Advertising',
    category: 'advertising',
    host: 'tag.rmp.rakuten.com',
    path: '/124.ct.js',
    at: 3220,
    requests: 2,
  },
  {
    name: 'Yahoo Advertising',
    category: 'advertising',
    host: 's.yimg.com',
    path: '/wi/ytc.js',
    at: 3400,
    requests: 1,
  },
];

/** Other third-party companies: 46 of them, so 60 in all. */
const OTHER_COMPANIES: Array<
  [string, 'social' | 'customer success' | 'cdn' | 'hosting' | 'other']
> = [
  ['Google Fonts', 'cdn'],
  ['Google Tag Manager', 'other'],
  ['Shopify', 'hosting'],
  ['Cloudflare CDN', 'cdn'],
  ['jsDelivr CDN', 'cdn'],
  ['unpkg', 'cdn'],
  ['Fastly', 'cdn'],
  ['Akamai', 'cdn'],
  ['Amazon Web Services', 'hosting'],
  ['YouTube', 'social'],
  ['Instagram', 'social'],
  ['Twitter', 'social'],
  ['Pinterest', 'social'],
  ['Zendesk', 'customer success'],
  ['Gorgias', 'customer success'],
  ['Intercom', 'customer success'],
  ['Stripe', 'other'],
  ['PayPal', 'other'],
  ['Klarna', 'other'],
  ['Afterpay', 'other'],
  ['Yotpo', 'other'],
  ['Trustpilot', 'other'],
  ['Okendo', 'other'],
  ['Rebuy', 'other'],
  ['Searchanise', 'other'],
  ['Algolia', 'other'],
  ['Recharge', 'other'],
  ['Attentive', 'other'],
  ['Postscript', 'other'],
  ['Privy', 'other'],
  ['Justuno', 'other'],
  ['OneTrust', 'other'],
  ['Cookiebot', 'other'],
  ['Sentry', 'other'],
  ['New Relic', 'other'],
  ['Bugsnag', 'other'],
  ['Vimeo', 'other'],
  ['Wistia', 'other'],
  ['Typekit', 'other'],
  ['Font Awesome', 'other'],
  ['Loox', 'other'],
  ['Route', 'other'],
  ['Narvar', 'other'],
  ['Smile.io', 'other'],
  ['LoyaltyLion', 'other'],
  ['reviewpanel-cdn.example', 'other'],
];

function buildWaterfall(): Row[] {
  const rows: Row[] = [
    row(FINAL_URL, 'document', 0, [10, 20, 20, 310, 40], false, 88_000),
    row(`https://${CDN}/app.4f2a.css`, 'style', 420, [-1, -1, -1, 80, 60], false, 64_000),
    row(`https://${CDN}/app.91be.js`, 'script', 430, [-1, -1, -1, 90, 210], false, 410_000),
    row(
      'https://www.googletagmanager.com/gtm.js?id=GTM-5XK2P9',
      'script',
      450,
      [20, 30, 30, 60, 90],
      true,
      96_000,
    ),
    row(
      'https://fonts.gstatic.com/s/inter/v13/latin.woff2',
      'font',
      520,
      [-1, 20, 20, 30, 40],
      true,
      48_000,
    ),
    row(
      `https://${CDN}/hero-storm-grey.avif`,
      'image',
      610,
      [-1, -1, -1, 160, 520],
      false,
      380_000,
    ),
  ];
  for (const t of TRACKERS) {
    rows.push(
      row(`https://${t.host}${t.path}`, 'script', t.at, [20, 30, 30, 60, 50], true, 42_000),
    );
  }
  // Fill up to 140 requests: product images, more scripts and beacons, spread over 6.9 s.
  let i = 0;
  while (rows.length < 140) {
    const start = 700 + Math.round((i * 6100) / 120);
    const third = i % 5 >= 3;
    const type = (['image', 'script', 'image', 'other', 'image'] as const)[i % 5]!;
    const url = third
      ? `https://widgets.reviewpanel-cdn.example/v2/${type}/${i}.js`
      : `https://${CDN}/products/ss26-item-${i}.${type === 'image' ? 'avif' : 'js'}`;
    rows.push(
      row(
        url,
        type,
        start,
        [-1, -1, -1, 60 + (i % 7) * 20, 40 + (i % 4) * 30],
        third,
        18_000 + (i % 9) * 6_000,
      ),
    );
    i++;
  }
  return rows.sort((a, b) => a.startMs - b.startMs);
}

const waterfall = buildWaterfall();

export const sampleOverview: OverviewSection = {
  schemaVersion: 1,
  inputUrl: FINAL_URL.replace('https://www.', 'http://'),
  finalUrl: FINAL_URL,
  redirectChain: [
    { url: FINAL_URL.replace('https://www.', 'http://'), status: 301 },
    { url: FINAL_URL.replace('www.', ''), status: 301 },
    { url: FINAL_URL, status: 200, ip: '104.18.22.61' },
  ],
  http: {
    status: 200,
    protocol: 'h2',
    h3Advertised: true,
    server: 'cloudflare',
    contentType: 'text/html; charset=utf-8',
    documentBytes: 412_000,
    documentTruncated: false,
  },
  hosting: {
    ip: '104.18.22.61',
    edge: 'cdn',
    asn: 13335,
    organization: 'Cloudflare',
    location: null,
    missingReason: "This address is a CDN edge, so where the site's own server is cannot be seen.",
  },
  page: {
    transferBytes: 4_800_000,
    requestCount: 140,
    loadMs: 6900,
    thirdPartyDomains: 61,
    blockedRequests: 0,
    missingReason: null,
  },
  screenshots: { desktop: null, phone: null, missingReason: 'Sample data has no screenshots.' },
  blockedBySite: null,
  robots: { checked: true, wildcardDisallowsPath: false },
};

export const sampleTech: TechSection = {
  technologies: [
    {
      id: 'shopify',
      name: 'Shopify',
      category: 'Ecommerce',
      website: 'https://www.shopify.com',
      version: null,
      confidence: 100,
      evidence: [
        { type: 'header', detail: 'x-shopid' },
        { type: 'cookie', detail: '_shopify_y' },
        { type: 'scriptSrc', detail: 'cdn.shopify.com/s/trekkie.js' },
      ],
    },
    {
      id: 'react',
      name: 'React',
      category: 'JavaScript frameworks',
      website: 'https://react.dev',
      version: '18.3.1',
      confidence: 100,
      evidence: [{ type: 'jsGlobal', detail: 'React.version = 18.3.1' }],
    },
    {
      id: 'cloudflare',
      name: 'Cloudflare',
      category: 'CDN',
      website: 'https://www.cloudflare.com',
      version: null,
      confidence: 100,
      evidence: [
        { type: 'header', detail: 'server: cloudflare' },
        { type: 'header', detail: 'cf-ray' },
      ],
    },
    {
      id: 'gtm',
      name: 'Google Tag Manager',
      category: 'Tag managers',
      website: 'https://tagmanager.google.com',
      version: null,
      confidence: 100,
      evidence: [{ type: 'scriptSrc', detail: 'www.googletagmanager.com/gtm.js' }],
    },
    {
      id: 'gworkspace',
      name: 'Google Workspace',
      category: 'Email',
      website: 'https://workspace.google.com',
      version: null,
      confidence: 90,
      evidence: [{ type: 'dns', detail: 'MX aspmx.l.google.com' }],
    },
    {
      id: 'hotjar',
      name: 'Hotjar',
      category: 'Analytics',
      website: 'https://www.hotjar.com',
      version: null,
      confidence: 100,
      evidence: [{ type: 'scriptSrc', detail: 'static.hotjar.com/c/hotjar-3318204.js' }],
    },
    {
      id: 'klaviyo',
      name: 'Klaviyo',
      category: 'Marketing automation',
      website: 'https://www.klaviyo.com',
      version: null,
      confidence: 100,
      evidence: [{ type: 'scriptSrc', detail: 'static.klaviyo.com/onsite/js/klaviyo.js' }],
    },
  ],
  basis: 'page',
  missingReason: null,
  rulesetVersion: 'sample',
  ruleCount: 150,
};

const companies: SecuritySection['thirdParties']['companies'] = [
  ...TRACKERS.map((t) => ({
    name: t.name,
    category: t.category,
    hosts: [t.host],
    requests: t.requests,
  })),
  ...OTHER_COMPANIES.map(([name, category], i) => ({
    name,
    category,
    hosts: [
      name === 'reviewpanel-cdn.example'
        ? 'widgets.reviewpanel-cdn.example'
        : `h${i}.${name.toLowerCase().replace(/[^a-z]/g, '')}.example`,
    ],
    requests: 1 + (i % 3),
  })),
];

const COUNTRIES = [
  'US',
  'US',
  'US',
  'US',
  'US',
  'US',
  'US',
  'US',
  'US',
  'IE',
  'IE',
  'IE',
  'DE',
  'DE',
  'NL',
  'NL',
  'GB',
  'FR',
  'SG',
];
const CDNS = ['Cloudflare', 'Google', 'Amazon CloudFront', 'Akamai', 'Fastly', 'Microsoft'];

function buildHosts(): SecuritySection['privacyMap']['hosts'] {
  const hosts: SecuritySection['privacyMap']['hosts'] = [];
  for (let i = 0; i < 84; i++) {
    const company = companies[i % companies.length]!;
    const host = i < companies.length ? company.hosts[0]! : `static${i}.${company.hosts[0]!}`;
    if (i < 19) {
      hosts.push({
        host,
        company: company.name,
        ip: `203.0.113.${i + 1}`,
        edge: 'origin-host',
        cdn: null,
        asn: 64500 + i,
        organization: `${company.name} hosting`,
        location: { city: null, country: COUNTRIES[i]!, latitude: null, longitude: null },
      });
    } else if (i < 77) {
      hosts.push({
        host,
        company: company.name,
        ip: `198.51.100.${i}`,
        edge: 'cdn',
        cdn: CDNS[i % CDNS.length]!,
        asn: null,
        organization: null,
        location: null,
      });
    } else {
      hosts.push({
        host,
        company: company.name,
        ip: null,
        edge: 'unknown',
        cdn: null,
        asn: null,
        organization: null,
        location: null,
      });
    }
  }
  return hosts;
}

export const sampleSecurity: SecuritySection = {
  schemaVersion: 1,
  https: {
    pageIsHttps: true,
    certificate: {
      valid: true,
      problem: null,
      protocol: 'TLSv1.3',
      cipher: 'TLS_AES_128_GCM_SHA256',
      issuer: "Let's Encrypt R11",
      subject: SITE,
      altNames: [SITE, 'harbourline-outfitters.example'],
      validFrom: '2026-11-06',
      validTo: '2027-01-26',
      daysToExpiry: 41,
    },
    httpRedirect: 'redirects',
    missingReason: null,
  },
  headers: [
    {
      name: 'Strict-Transport-Security',
      status: 'weak',
      value: 'max-age=86400',
      reason: 'max-age is 1 day; at least 180 days passes.',
    },
    {
      name: 'Content-Security-Policy',
      status: 'weak',
      value:
        "default-src 'self'; script-src 'self' 'unsafe-inline' https://*.googletagmanager.com https://connect.facebook.net; img-src * data:",
      reason: "The script rule allows 'unsafe-inline', so an injected script would still run.",
    },
    {
      name: 'X-Content-Type-Options',
      status: 'pass',
      value: 'nosniff',
      reason: 'Browsers will not guess file types.',
    },
    {
      name: 'X-Frame-Options',
      status: 'pass',
      value: 'SAMEORIGIN',
      reason: 'Other sites cannot frame this page.',
    },
    {
      name: 'Referrer-Policy',
      status: 'missing',
      value: null,
      reason: 'Not sent: the browser default decides what other sites see.',
    },
    {
      name: 'Permissions-Policy',
      status: 'missing',
      value: null,
      reason: 'Not sent: browser features keep their defaults.',
    },
    {
      name: 'Cross-Origin-Opener-Policy',
      status: 'missing',
      value: null,
      reason: 'Not sent: other windows can keep a reference to this one.',
    },
  ],
  cookies: {
    count: 9,
    firstParty: 6,
    thirdParty: 3,
    list: [
      {
        name: '_shopify_y',
        domain: '.harbourline-outfitters.example',
        party: 'first',
        secure: true,
        httpOnly: false,
        sameSite: 'Lax',
        session: false,
      },
      {
        name: '_shopify_s',
        domain: '.harbourline-outfitters.example',
        party: 'first',
        secure: true,
        httpOnly: false,
        sameSite: 'Lax',
        session: false,
      },
      {
        name: 'cart_currency',
        domain: SITE,
        party: 'first',
        secure: false,
        httpOnly: false,
        sameSite: 'Lax',
        session: false,
      },
      {
        name: '_landing_page',
        domain: SITE,
        party: 'first',
        secure: false,
        httpOnly: false,
        sameSite: null,
        session: true,
      },
      {
        name: 'secure_customer_sig',
        domain: SITE,
        party: 'first',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
        session: false,
      },
      {
        name: 'localization',
        domain: SITE,
        party: 'first',
        secure: true,
        httpOnly: false,
        sameSite: 'Lax',
        session: false,
      },
      {
        name: '_fbp',
        domain: '.facebook.com',
        party: 'third',
        secure: true,
        httpOnly: false,
        sameSite: 'None',
        session: false,
      },
      {
        name: 'IDE',
        domain: '.doubleclick.net',
        party: 'third',
        secure: true,
        httpOnly: true,
        sameSite: 'None',
        session: false,
      },
      {
        name: '_hjSessionUser_3318204',
        domain: '.hotjar.com',
        party: 'third',
        secure: true,
        httpOnly: false,
        sameSite: 'None',
        session: false,
      },
    ],
    missingReason: null,
  },
  mixedContent: { count: 0, urls: [], missingReason: null },
  email: {
    spf: {
      status: 'pass',
      value: 'v=spf1 include:_spf.google.com ~all',
      reason: 'Lists the servers allowed to send mail.',
      all: '~all',
    },
    dmarc: {
      status: 'weak',
      value: 'v=DMARC1; p=none; rua=mailto:dmarc@harbourline-outfitters.example',
      reason: 'p=none only asks for reports; forged mail is still delivered.',
      policy: 'none',
    },
    missingReason: null,
  },
  thirdParties: { companies, missingReason: null },
  privacyMap: {
    hosts: buildHosts(),
    total: 84,
    located: 19,
    cdn: 58,
    title:
      'Located 19 of 84 third-party hosts; 58 are served through CDNs whose server location cannot be known; 7 could not be placed.',
    missingReason: null,
  },
  blocked: { count: 0, message: null },
  grades: {
    security: {
      grade: 'C',
      points: 65,
      outOf: 100,
      explanation:
        "C: 65 of 100 points. Missing: HSTS, CSP without 'unsafe-inline', Referrer-Policy, Secure cookies.",
    },
    privacy: {
      grade: 'F',
      trackers: 14,
      explanation:
        'F: 14 advertising or analytics companies contacted before any interaction (Amazon Ads, Bing Ads, Criteo, Google Analytics, Google/Doubleclick Ads and 9 more).',
    },
  },
};

export const sampleSpeed: SpeedSection = {
  schemaVersion: 1,
  lighthouse: {
    runsCompleted: 0,
    runsPlanned: 3,
    score: null,
    range: null,
    metrics: null,
    opportunities: [],
    missingReason:
      'Lighthouse run 1 of 3 passed the 45 second limit, so runs 2 and 3 were skipped.',
  },
  crux: {
    level: null,
    lcp: null,
    inp: null,
    cls: null,
    fcp: null,
    ttfb: null,
    missingReason: "Not enough real-user data in Google's Chrome UX Report for this site.",
  },
  waterfall: { rows: waterfall, rest: { count: 0, transferBytes: 0 } },
  weight: {
    totalBytes: 4_800_000,
    requests: 140,
    byType: {
      document: 88_000,
      script: 2_000_000,
      style: 64_000,
      image: 2_400_000,
      font: 48_000,
      media: 0,
      other: 200_000,
    },
    byParty: { first: 3_100_000, third: 1_700_000 },
  },
  heaviest: [
    { url: `https://${CDN}/app.91be.js`, type: 'script', transferBytes: 410_000 },
    { url: `https://${CDN}/hero-storm-grey.avif`, type: 'image', transferBytes: 380_000 },
  ],
  unused: {
    js: {
      totalBytes: 2_000_000,
      unusedBytes: 1_100_000,
      files: [
        {
          url: `https://${CDN}/app.91be.js`,
          totalBytes: 410_000,
          unusedBytes: 260_000,
          unusedPercent: 63,
        },
      ],
    },
    css: { totalBytes: 64_000, unusedBytes: 41_000, files: [] },
  },
  thirdParties: TRACKERS.map((t) => ({
    name: t.name,
    category: t.category,
    requests: t.requests,
    transferBytes: 42_000,
  })),
  grade: {
    grade: null,
    explanation:
      'No grade: Lighthouse did not finish, and the speed grade comes from the Lighthouse score.',
    between: null,
  },
};

export const sampleReport: Report = {
  schemaVersion: 1,
  scanId: SAMPLE_ID,
  inputUrl: sampleOverview.inputUrl,
  finalUrl: FINAL_URL,
  createdAt: '2026-12-10T09:13:00Z',
  finishedAt: '2026-12-10T09:14:11Z',
  sections: {
    overview: { status: 'ok', data: sampleOverview },
    tech: { status: 'ok', data: sampleTech },
    speed: { status: 'partial', data: sampleSpeed },
    security: { status: 'ok', data: sampleSecurity },
  },
  grades: { security: 'C', privacy: 'F' },
  rulesetVersion: 'sample',
};
