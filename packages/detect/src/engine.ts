import { RuleSchema, type Category, type Rule } from './schema.js';
import { isSafePattern } from './regex-safety.js';
import type { SignalSnapshot } from './snapshot.js';

// The detection engine (PLAN.md section 11.2). Pure and deterministic: the same snapshot and
// rules always give the same result, which is what makes the benchmark repeatable.

/** Every input to a rule regex is cut to this length, so no page can make matching slow. */
export const MAX_INPUT_CHARS = 4096;
/** A technology is reported from this confidence up. */
export const REPORT_THRESHOLD = 50;
const MAX_VERSION_CHARS = 40;
const MAX_DETAIL_CHARS = 160;

export type EvidenceType =
  | 'header'
  | 'cookie'
  | 'scriptSrc'
  | 'meta'
  | 'jsGlobal'
  | 'selector'
  | 'requestUrl'
  | 'dns'
  | 'implied';

/** One reason we think a technology is there (honesty rule H4). */
export interface Evidence {
  type: EvidenceType;
  detail: string;
}

export interface Detection {
  id: string;
  name: string;
  category: Category;
  website: string;
  version: string | null;
  confidence: number;
  evidence: Evidence[];
}

export class RuleError extends Error {
  constructor(
    readonly ruleId: string,
    message: string,
  ) {
    super(`rule ${ruleId}: ${message}`);
  }
}

interface CompiledSignal {
  type: Exclude<EvidenceType, 'implied'>;
  confidence: number;
  version: string | undefined;
  /** Returns the evidence detail and the regex match (for the version), or null. */
  test: (
    s: SignalSnapshot,
  ) => { detail: string; match: RegExpExecArray | null; value?: string } | null;
}

interface CompiledRule {
  rule: Rule;
  signals: CompiledSignal[];
}

export interface RuleSet {
  rules: ReadonlyMap<string, CompiledRule>;
  /** JS global paths the page probe must look up. */
  probePaths: string[];
  /** CSS selectors the page probe must test. */
  probeSelectors: string[];
}

const cap = (text: string) =>
  text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;
const short = (text: string) =>
  text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS - 3)}...` : text;

/**
 * Compiles a regex from a rule. Patterns that could backtrack catastrophically (nested
 * quantifiers and the like) are refused at load time, before any page is matched.
 */
function compile(ruleId: string, source: string): RegExp {
  let re: RegExp;
  try {
    re = new RegExp(source, 'i');
  } catch (error) {
    throw new RuleError(
      ruleId,
      `invalid regex ${JSON.stringify(source)}: ${(error as Error).message}`,
    );
  }
  if (!isSafePattern(source))
    throw new RuleError(ruleId, `regex may backtrack catastrophically: ${JSON.stringify(source)}`);
  return re;
}

function compileRule(rule: Rule): CompiledRule {
  const id = rule.id;
  const out: CompiledSignal[] = [];
  const s = rule.signals;

  for (const h of s.headers) {
    const re = h.value === undefined ? null : compile(id, h.value);
    out.push({
      type: 'header',
      confidence: h.confidence,
      version: h.version,
      test: (snap) => {
        const value = snap.headers[h.name];
        if (value === undefined) return null;
        const match = re ? re.exec(cap(value)) : null;
        if (re && !match) return null;
        return { detail: short(`${h.name}: ${value}`), match };
      },
    });
  }
  for (const c of s.cookies) {
    const re = compile(id, c.name);
    out.push({
      type: 'cookie',
      confidence: c.confidence,
      version: undefined,
      test: (snap) => {
        const name = snap.cookies.find((n) => re.test(cap(n)));
        return name === undefined ? null : { detail: short(`cookie ${name}`), match: null };
      },
    });
  }
  const listSignal = (
    type: 'scriptSrc' | 'requestUrl',
    list: (snap: SignalSnapshot) => string[],
    p: Rule['signals']['scriptSrc'][number],
  ) => {
    const re = compile(id, p.pattern);
    out.push({
      type,
      confidence: p.confidence,
      version: p.version,
      test: (snap) => {
        for (const item of list(snap)) {
          const match = re.exec(cap(item));
          if (match) return { detail: short(item), match };
        }
        return null;
      },
    });
  };
  for (const p of s.scriptSrc) listSignal('scriptSrc', (snap) => snap.scriptSrcs, p);
  for (const p of s.requestUrls) listSignal('requestUrl', (snap) => snap.requestUrls, p);
  for (const m of s.meta) {
    const re = m.content === undefined ? null : compile(id, m.content);
    const key = m.name.toLowerCase();
    out.push({
      type: 'meta',
      confidence: m.confidence,
      version: m.version,
      test: (snap) => {
        for (const tag of snap.meta) {
          if (tag.key.toLowerCase() !== key) continue;
          const match = re ? re.exec(cap(tag.content)) : null;
          if (re && !match) continue;
          return { detail: short(`<meta ${key}="${tag.content}">`), match };
        }
        return null;
      },
    });
  }
  for (const g of s.jsGlobals) {
    const re = g.value === undefined ? null : compile(id, g.value);
    out.push({
      type: 'jsGlobal',
      confidence: g.confidence,
      version: g.version,
      test: (snap) => {
        if (!Object.hasOwn(snap.jsGlobals, g.path)) return null;
        const raw = snap.jsGlobals[g.path];
        const value = raw === null || raw === undefined ? undefined : String(raw);
        if (re) {
          if (value === undefined) return null;
          const match = re.exec(cap(value));
          if (!match) return null;
          return { detail: short(`window.${g.path} = ${JSON.stringify(value)}`), match, value };
        }
        const detail =
          value === undefined
            ? `window.${g.path} exists`
            : `window.${g.path} = ${JSON.stringify(value)}`;
        return { detail: short(detail), match: null, ...(value !== undefined ? { value } : {}) };
      },
    });
  }
  for (const sel of s.selectors) {
    out.push({
      type: 'selector',
      confidence: sel.confidence,
      version: undefined,
      test: (snap) =>
        snap.selectors[sel.css] === true
          ? { detail: short(`element ${sel.css}`), match: null }
          : null,
    });
  }
  for (const d of s.dns) {
    const re = compile(id, d.pattern);
    out.push({
      type: 'dns',
      confidence: d.confidence,
      version: undefined,
      test: (snap) => {
        const rec = snap.dns.find((r) => r.type === d.type && re.test(cap(r.value)));
        return rec ? { detail: short(`${rec.type} ${rec.value}`), match: null } : null;
      },
    });
  }
  return { rule, signals: out };
}

/** Validates and compiles rules. Throws RuleError on the first problem. */
export function loadRules(inputs: unknown[]): RuleSet {
  const rules = new Map<string, CompiledRule>();
  for (const input of inputs) {
    const parsed = RuleSchema.safeParse(input);
    if (!parsed.success) {
      const id = (input as { id?: unknown })?.id;
      const where = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new RuleError(typeof id === 'string' ? id : '(no id)', where);
    }
    if (rules.has(parsed.data.id)) throw new RuleError(parsed.data.id, 'duplicate id');
    rules.set(parsed.data.id, compileRule(parsed.data));
  }
  for (const { rule } of rules.values()) {
    for (const ref of [...rule.implies, ...rule.excludes]) {
      if (!rules.has(ref)) throw new RuleError(rule.id, `refers to unknown rule ${ref}`);
      if (ref === rule.id) throw new RuleError(rule.id, 'refers to itself');
    }
  }
  const probePaths = new Set<string>();
  const probeSelectors = new Set<string>();
  for (const { rule } of rules.values()) {
    for (const g of rule.signals.jsGlobals) probePaths.add(g.path);
    for (const s of rule.signals.selectors) probeSelectors.add(s.css);
  }
  return { rules, probePaths: [...probePaths].sort(), probeSelectors: [...probeSelectors].sort() };
}

/** Fills "$1" style references from a match, or takes the global's value for "value". */
function versionFrom(
  template: string | undefined,
  hit: { match: RegExpExecArray | null; value?: string },
): string | null {
  if (template === undefined) return null;
  let out: string;
  if (template === 'value') {
    out = hit.value ?? '';
  } else {
    if (!hit.match) return null;
    const match = hit.match;
    let missing = false;
    out = template.replace(/\$([1-9])/g, (_, n: string) => {
      const group = match[Number(n)];
      if (group === undefined || group === '') missing = true;
      return group ?? '';
    });
    if (missing) return null;
  }
  out = out.trim();
  // A version is short and plain. Anything else is page text we should not echo.
  if (out === '' || out.length > MAX_VERSION_CHARS || !/^[\w.+-]+$/.test(out)) return null;
  return out;
}

/** Runs every rule on a snapshot. Sorted by category, then name. */
export function detect(snapshot: SignalSnapshot, ruleSet: RuleSet): Detection[] {
  const found = new Map<string, Detection>();

  for (const { rule, signals } of ruleSet.rules.values()) {
    const hits: Array<{
      signal: CompiledSignal;
      hit: NonNullable<ReturnType<CompiledSignal['test']>>;
    }> = [];
    for (const signal of signals) {
      const hit = signal.test(snapshot);
      if (hit) hits.push({ signal, hit });
    }
    if (hits.length === 0) continue;
    const confidence = Math.min(
      100,
      hits.reduce((sum, h) => sum + h.signal.confidence, 0),
    );
    if (confidence < REPORT_THRESHOLD) continue;
    // Version: the first one found, trying the most confident signals first.
    const byConfidence = [...hits].sort((a, b) => b.signal.confidence - a.signal.confidence);
    let version: string | null = null;
    for (const h of byConfidence) {
      version = versionFrom(h.signal.version, h.hit);
      if (version !== null) break;
    }
    found.set(rule.id, {
      id: rule.id,
      name: rule.name,
      category: rule.category,
      website: rule.website,
      version,
      confidence,
      evidence: hits.map((h) => ({ type: h.signal.type, detail: h.hit.detail })),
    });
  }

  // implies, transitively. Each step carries the confidence of what implied it; a visited set
  // per starting technology stops cycles (a implies b implies a).
  for (const start of [...found.values()]) {
    const visited = new Set<string>([start.id]);
    const queue: Array<{ id: string; by: Detection }> = ruleSet.rules
      .get(start.id)!
      .rule.implies.map((id) => ({ id, by: start }));
    while (queue.length > 0) {
      const { id, by } = queue.shift()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const target = ruleSet.rules.get(id)!.rule;
      const evidence: Evidence = { type: 'implied', detail: `implied by ${by.name}` };
      const existing = found.get(id);
      let current: Detection;
      if (existing) {
        if (!existing.evidence.some((e) => e.type === 'implied' && e.detail === evidence.detail)) {
          existing.evidence.push(evidence);
        }
        existing.confidence = Math.max(existing.confidence, by.confidence);
        current = existing;
      } else {
        current = {
          id,
          name: target.name,
          category: target.category,
          website: target.website,
          version: null,
          confidence: by.confidence,
          evidence: [evidence],
        };
        found.set(id, current);
      }
      for (const next of target.implies) queue.push({ id: next, by: current });
    }
  }

  // excludes: the more confident technology wins; on a tie, the one that declares the exclusion.
  const ordered = [...found.values()].sort(
    (a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id),
  );
  const removed = new Set<string>();
  for (const d of ordered) {
    if (removed.has(d.id)) continue;
    for (const ex of ruleSet.rules.get(d.id)!.rule.excludes) {
      const other = found.get(ex);
      if (other && other.confidence <= d.confidence) removed.add(ex);
    }
  }
  return [...found.values()]
    .filter((d) => !removed.has(d.id))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}
