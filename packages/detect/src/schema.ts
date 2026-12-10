import { z } from 'zod';

// The rules format (PLAN.md section 11.1). One JSON file per technology under
// packages/detect/rules/<category>/<id>.json. docs/rules-schema.md explains every field.

/** Closed list of categories. A new one is a deliberate change to this list and the docs. */
export const CATEGORIES = [
  'js-framework',
  'js-library',
  'ui-library',
  'cms',
  'site-builder',
  'ecommerce',
  'cdn',
  'hosting',
  'paas',
  'analytics',
  'tag-manager',
  'advertising',
  'session-replay',
  'ab-testing',
  'consent',
  'payments',
  'fonts',
  'chat',
  'email',
  'dns-provider',
  'server',
  'language',
  'security',
  'video',
  'maps',
  'search',
  'monitoring',
  'auth',
  'build-tool',
  'misc',
] as const;
export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;

const RULE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const confidence = z.number().int().min(1).max(100).default(100);
/**
 * Where the version comes from: "$1" to "$9" for a capture group of the signal's regex, or
 * "value" for the string value of a JS global. Literal text around a group is allowed ("v$1").
 */
const version = z
  .string()
  .max(40)
  .regex(/^(value|[^$]*(\$[1-9][^$]*)+)$/, 'use $1 to $9, or "value" for a JS global')
  .optional();
/** A JavaScript regular expression source, without slashes. Matched case-insensitively. */
const pattern = z.string().min(1).max(300);

const HeaderSignal = z.strictObject({
  /** Response header name of the main document, lowercase. */
  name: z.string().regex(/^[a-z0-9-]+$/, 'lowercase header name'),
  /** Regex on the value. Without it the header's presence is enough. */
  value: pattern.optional(),
  version,
  confidence,
});
const CookieSignal = z.strictObject({
  /** Regex on the cookie name. Cookie values are never read. */
  name: pattern,
  confidence,
});
const PatternSignal = z.strictObject({ pattern, version, confidence });
const MetaSignal = z.strictObject({
  /** name, property or http-equiv of the meta tag, lowercase. */
  name: z.string().min(1).max(100),
  /** Regex on the content. Without it the tag's presence is enough. */
  content: pattern.optional(),
  version,
  confidence,
});
const JsGlobalSignal = z.strictObject({
  /** Dotted path from window, for example "__NEXT_DATA__" or "jQuery.fn.jquery". */
  path: z.string().regex(/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*){0,5}$/, 'dotted identifier path'),
  /** Regex on the value (string or number). Without it existence is enough. */
  value: pattern.optional(),
  version,
  confidence,
});
const SelectorSignal = z.strictObject({
  /** A CSS selector that must match at least one element of the final DOM. */
  css: z.string().min(1).max(200),
  confidence,
});
const DnsSignal = z.strictObject({
  type: z.enum(['MX', 'TXT', 'CNAME', 'NS']),
  pattern,
  confidence,
});

export const RuleSchema = z.strictObject({
  id: z.string().regex(RULE_ID, 'lowercase letters, digits and dashes'),
  name: z.string().min(1).max(80),
  category: CategorySchema,
  website: z.url().refine((u) => u.startsWith('https://'), 'https only'),
  /** Technologies this one always brings with it. Applied transitively. */
  implies: z.array(z.string().regex(RULE_ID)).default([]),
  /** Technologies that cannot be present together with this one. */
  excludes: z.array(z.string().regex(RULE_ID)).default([]),
  signals: z.strictObject({
    headers: z.array(HeaderSignal).default([]),
    cookies: z.array(CookieSignal).default([]),
    scriptSrc: z.array(PatternSignal).default([]),
    meta: z.array(MetaSignal).default([]),
    jsGlobals: z.array(JsGlobalSignal).default([]),
    selectors: z.array(SelectorSignal).default([]),
    requestUrls: z.array(PatternSignal).default([]),
    dns: z.array(DnsSignal).default([]),
  }),
});
export type RuleInput = z.input<typeof RuleSchema>;
export type Rule = z.output<typeof RuleSchema>;
export type SignalType = keyof Rule['signals'];
