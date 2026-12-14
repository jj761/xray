import { z } from 'zod';

export const SECTION_NAMES = ['overview', 'tech', 'speed', 'security'] as const;
export const SectionNameSchema = z.enum(SECTION_NAMES);
export type SectionName = z.infer<typeof SectionNameSchema>;

export const HopSchema = z.object({
  url: z.string(),
  status: z.number().int().optional(),
  /** Address the connection went to (the pinned address). */
  ip: z.string().optional(),
  location: z.string().optional(),
});
export type Hop = z.infer<typeof HopSchema>;

/**
 * Overview section. A null field means "not measured", never "zero" (honesty rule H3). The
 * reason for a missing group of fields is in its `missingReason`.
 */
export const OverviewSectionSchema = z.object({
  schemaVersion: z.literal(1),
  inputUrl: z.string(),
  finalUrl: z.string(),
  redirectChain: z.array(HopSchema),
  http: z.object({
    status: z.number().int(),
    /** What the server negotiated for HTTPS, or http/1.1 for plain HTTP. */
    protocol: z.enum(['http/1.1', 'h2']).nullable(),
    /** True when the alt-svc header advertises HTTP/3. Advertised, not verified. */
    h3Advertised: z.boolean(),
    server: z.string().nullable(),
    contentType: z.string().nullable(),
    documentBytes: z.number().int(),
    documentTruncated: z.boolean(),
  }),
  hosting: z.object({
    ip: z.string().nullable(),
    /** cdn: the address belongs to a CDN edge, so the origin is not visible. */
    edge: z.enum(['cdn', 'origin', 'unknown']),
    asn: z.number().int().nullable(),
    organization: z.string().nullable(),
    /** Approximate city level location, only for addresses that are not CDN or anycast. */
    location: z.string().nullable(),
    missingReason: z.string().nullable(),
  }),
  page: z.object({
    transferBytes: z.number().int().nullable(),
    requestCount: z.number().int().nullable(),
    loadMs: z.number().int().nullable(),
    thirdPartyDomains: z.number().int().nullable(),
    /** Requests the scanner refused to make for the page (unsafe address, budget). */
    blockedRequests: z.number().int().nullable(),
    missingReason: z.string().nullable(),
  }),
  /** API paths of the screenshots (WebP). Null when not taken, with the reason. */
  screenshots: z.object({
    desktop: z.string().nullable(),
    phone: z.string().nullable(),
    missingReason: z.string().nullable(),
  }),
  /**
   * Set when the site answered with a bot challenge or block page (PLAN.md section 7.3). The
   * report then shows only what was gathered without the browser.
   */
  blockedBySite: z
    .object({
      vendor: z.string(),
      /** What matched, for example "header cf-mitigated: challenge". */
      evidence: z.string(),
    })
    .nullable(),
  robots: z.object({
    /** True when robots.txt was fetched and read. */
    checked: z.boolean(),
    /** True when a "User-agent: *" group disallows this path. Reported, does not block the scan. */
    wildcardDisallowsPath: z.boolean(),
  }),
});
export type OverviewSection = z.infer<typeof OverviewSectionSchema>;

/**
 * Tech section (PLAN.md section 11.2). Every technology lists the signals that matched, so the
 * report can show why we think it is there (honesty rule H4).
 */
export const TechSectionSchema = z.object({
  technologies: z
    .array(
      z.object({
        id: z.string().max(64),
        name: z.string().max(80),
        category: z.string().max(40),
        website: z.string().max(200),
        version: z.string().max(40).nullable(),
        confidence: z.number().int().min(0).max(100),
        evidence: z
          .array(
            z.object({
              type: z.enum([
                'header',
                'cookie',
                'scriptSrc',
                'meta',
                'jsGlobal',
                'selector',
                'requestUrl',
                'dns',
                'implied',
              ]),
              detail: z.string().max(200),
            }),
          )
          .min(1)
          .max(50),
      }),
    )
    .max(300),
  /**
   * What the detection looked at: the recorded page (headers, scripts, requests, globals, DOM,
   * DNS), or only the quick check's headers and DNS when the browser could not record the page.
   */
  basis: z.enum(['page', 'headers_only']),
  /** Why page signals are missing (browser failure or bot challenge), else null. */
  missingReason: z.string().max(60).nullable(),
  /** Version of the rules that produced this list (a hash of the rule files). */
  rulesetVersion: z.string().max(40),
  ruleCount: z.number().int().min(0),
});
export type TechSection = z.infer<typeof TechSectionSchema>;

const ms = z.number().nonnegative();
const bytes = z.number().int().nonnegative();
const shortUrl = z.string().max(300);

/** Resource buckets for page weight (PLAN.md section 9.3). */
export const WEIGHT_TYPES = [
  'document',
  'script',
  'style',
  'image',
  'font',
  'media',
  'other',
] as const;
export const WeightTypeSchema = z.enum(WEIGHT_TYPES);
export type WeightType = z.infer<typeof WeightTypeSchema>;

const LabMetricsSchema = z.object({
  fcpMs: ms.nullable(),
  lcpMs: ms.nullable(),
  tbtMs: ms.nullable(),
  cls: z.number().nonnegative().nullable(),
  speedIndexMs: ms.nullable(),
});

const CruxMetricSchema = z.object({
  p75: z.number().nonnegative(),
  /** Share of page loads that were good, needs improvement and poor, 0 to 1. */
  good: z.number().min(0).max(1),
  needsImprovement: z.number().min(0).max(1),
  poor: z.number().min(0).max(1),
});

const UnusedSchema = z.object({
  totalBytes: bytes,
  unusedBytes: bytes,
  /** Top 10 files by unused bytes. */
  files: z
    .array(
      z.object({
        url: shortUrl,
        totalBytes: bytes,
        unusedBytes: bytes,
        unusedPercent: z.number().min(0).max(100),
      }),
    )
    .max(10),
});

/**
 * Speed section (PLAN.md section 9.3). Lab numbers come from Lighthouse, real-user numbers from
 * the Chrome UX Report, and the rest from the recording pass. Missing parts are null with a
 * reason (H3).
 */
export const SpeedSectionSchema = z.object({
  schemaVersion: z.literal(1),
  lighthouse: z.object({
    /** Runs that finished, and the runs a scan uses (1 or 3, from the variance study). */
    runsCompleted: z.number().int().min(0),
    runsPlanned: z.number().int().min(1),
    /** Median performance score, 0 to 100. */
    score: z.number().min(0).max(100).nullable(),
    range: z.object({ min: z.number(), max: z.number() }).nullable(),
    /** Medians of the lab metrics. */
    metrics: LabMetricsSchema.nullable(),
    /** Render-blocking resources and image savings as Lighthouse estimates them. */
    opportunities: z
      .array(
        z.object({
          id: z.string().max(60),
          title: z.string().max(120),
          savingsMs: ms.nullable(),
          savingsBytes: bytes.nullable(),
        }),
      )
      .max(20),
    missingReason: z.string().max(120).nullable(),
  }),
  crux: z.object({
    /** Which CrUX record was used: this URL, or the whole origin when the URL has none. */
    level: z.enum(['url', 'origin']).nullable(),
    lcp: CruxMetricSchema.nullable(),
    inp: CruxMetricSchema.nullable(),
    cls: CruxMetricSchema.nullable(),
    fcp: CruxMetricSchema.nullable(),
    ttfb: CruxMetricSchema.nullable(),
    missingReason: z.string().max(120).nullable(),
  }),
  waterfall: z.object({
    /** First requests by start time, each with its phases in milliseconds (-1: not part of it). */
    rows: z
      .array(
        z.object({
          url: shortUrl,
          type: WeightTypeSchema,
          status: z.number().int().nullable(),
          thirdParty: z.boolean(),
          startMs: ms,
          dnsMs: z.number(),
          connectMs: z.number(),
          tlsMs: z.number(),
          waitMs: z.number(),
          downloadMs: z.number(),
          transferBytes: bytes,
          failed: z.boolean(),
        }),
      )
      .max(150),
    /** Requests after the first 150, summarized. */
    rest: z.object({ count: z.number().int().nonnegative(), transferBytes: bytes }),
  }),
  weight: z.object({
    totalBytes: bytes,
    requests: z.number().int().nonnegative(),
    byType: z.record(WeightTypeSchema, bytes),
    byParty: z.object({ first: bytes, third: bytes }),
  }),
  heaviest: z
    .array(z.object({ url: shortUrl, type: WeightTypeSchema, transferBytes: bytes }))
    .max(10),
  unused: z.object({ js: UnusedSchema, css: UnusedSchema }),
  /** Third parties grouped by company (third-party-web entities), else by registrable domain. */
  thirdParties: z
    .array(
      z.object({
        name: z.string().max(80),
        category: z.string().max(40).nullable(),
        requests: z.number().int().nonnegative(),
        transferBytes: bytes,
      }),
    )
    .max(100),
  grade: z.object({
    grade: z.enum(['A', 'B', 'C', 'D', 'F']).nullable(),
    explanation: z.string().max(300),
    between: z.tuple([z.string(), z.string()]).nullable(),
  }),
});
export type SpeedSection = z.infer<typeof SpeedSectionSchema>;

/** Data schema for every section that exists. Sections not listed here cannot carry data yet. */
/** Pass, weak or missing, with a one-line reason (PLAN.md section 12.2). */
export const CheckStatusSchema = z.enum(['pass', 'weak', 'missing']);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;

const check = z.object({
  status: CheckStatusSchema,
  /** The header or record as the site sent it (truncated), or null when missing. */
  value: z.string().max(300).nullable(),
  reason: z.string().max(200),
});

/** Third-party categories shown in the report, from third-party-web's categories. */
export const THIRD_PARTY_CATEGORIES = [
  'advertising',
  'analytics',
  'social',
  'customer success',
  'cdn',
  'hosting',
  'other',
] as const;
export const ThirdPartyCategorySchema = z.enum(THIRD_PARTY_CATEGORIES);
export type ThirdPartyCategory = z.infer<typeof ThirdPartyCategorySchema>;

export const LocationSchema = z.object({
  city: z.string().max(80).nullable(),
  country: z.string().max(2).nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
});

/**
 * Security and privacy section (PLAN.md section 12.2). A null count means "not measured", with
 * the reason in the group's missingReason (H3).
 */
export const SecuritySectionSchema = z.object({
  schemaVersion: z.literal(1),
  https: z.object({
    pageIsHttps: z.boolean(),
    certificate: z
      .object({
        valid: z.boolean(),
        /** Why it is not valid, in words, or null. */
        problem: z.string().max(200).nullable(),
        protocol: z.string().max(20).nullable(),
        cipher: z.string().max(80).nullable(),
        issuer: z.string().max(200).nullable(),
        subject: z.string().max(200).nullable(),
        altNames: z.array(z.string().max(200)).max(20),
        validFrom: z.string().max(40).nullable(),
        validTo: z.string().max(40).nullable(),
        daysToExpiry: z.number().int().nullable(),
      })
      .nullable(),
    /** What the http:// address does: redirect to HTTPS, answer without redirecting, or not
     * answer at all. Null when it could not be checked. */
    httpRedirect: z.enum(['redirects', 'no_redirect', 'not_served']).nullable(),
    missingReason: z.string().max(200).nullable(),
  }),
  headers: z.array(check.extend({ name: z.string().max(40) })).max(10),
  cookies: z.object({
    count: z.number().int().nonnegative().nullable(),
    firstParty: z.number().int().nonnegative().nullable(),
    thirdParty: z.number().int().nonnegative().nullable(),
    /** Names and flags only; values are never read. */
    list: z
      .array(
        z.object({
          name: z.string().max(100),
          domain: z.string().max(200),
          party: z.enum(['first', 'third']),
          secure: z.boolean(),
          httpOnly: z.boolean(),
          sameSite: z.enum(['Strict', 'Lax', 'None']).nullable(),
          session: z.boolean(),
        }),
      )
      .max(100),
    missingReason: z.string().max(200).nullable(),
  }),
  mixedContent: z.object({
    count: z.number().int().nonnegative().nullable(),
    urls: z.array(shortUrl).max(50),
    missingReason: z.string().max(200).nullable(),
  }),
  email: z.object({
    /** Null when DNS could not be read. */
    spf: check.extend({ all: z.enum(['-all', '~all', '?all', '+all']).nullable() }).nullable(),
    dmarc: check.extend({ policy: z.enum(['none', 'quarantine', 'reject']).nullable() }).nullable(),
    missingReason: z.string().max(200).nullable(),
  }),
  /** Companies contacted before any interaction, from third-party-web, else by domain. */
  thirdParties: z.object({
    companies: z
      .array(
        z.object({
          name: z.string().max(80),
          category: ThirdPartyCategorySchema,
          hosts: z.array(z.string().max(200)).max(20),
          requests: z.number().int().nonnegative(),
        }),
      )
      .max(100),
    missingReason: z.string().max(200).nullable(),
  }),
  /**
   * Where the third-party hosts are (H2): a location only for an address that is not a CDN edge.
   * The title says how many could be placed, built from the counts.
   */
  privacyMap: z.object({
    hosts: z
      .array(
        z.object({
          host: z.string().max(200),
          company: z.string().max(80).nullable(),
          ip: z.string().max(45).nullable(),
          edge: z.enum(['cdn', 'origin-host', 'unknown']),
          cdn: z.string().max(80).nullable(),
          asn: z.number().int().nullable(),
          organization: z.string().max(200).nullable(),
          location: LocationSchema.nullable(),
        }),
      )
      .max(150),
    total: z.number().int().nonnegative(),
    located: z.number().int().nonnegative(),
    cdn: z.number().int().nonnegative(),
    title: z.string().max(300),
    missingReason: z.string().max(200).nullable(),
  }),
  /** Requests the scanner's safety rules stopped. The message is null when there were none. */
  blocked: z.object({
    count: z.number().int().nonnegative().nullable(),
    message: z.string().max(200).nullable(),
  }),
  grades: z.object({
    security: z.object({
      grade: z.enum(['A', 'B', 'C', 'D', 'F']),
      points: z.number().int().nonnegative(),
      outOf: z.number().int().nonnegative(),
      explanation: z.string().max(400),
    }),
    privacy: z.object({
      grade: z.enum(['A', 'B', 'C', 'D', 'F']).nullable(),
      trackers: z.number().int().nonnegative().nullable(),
      explanation: z.string().max(400),
    }),
  }),
});
export type SecuritySection = z.infer<typeof SecuritySectionSchema>;

export const SECTION_DATA_SCHEMAS: Partial<Record<SectionName, z.ZodType>> = {
  overview: OverviewSectionSchema,
  tech: TechSectionSchema,
  speed: SpeedSectionSchema,
  security: SecuritySectionSchema,
};
