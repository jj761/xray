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

/** Data schema for every section that exists. Sections not listed here cannot carry data yet. */
export const SECTION_DATA_SCHEMAS: Partial<Record<SectionName, z.ZodType>> = {
  overview: OverviewSectionSchema,
  tech: TechSectionSchema,
};
