// A small robots.txt reader (RFC 9309 rules for groups, Allow/Disallow, "*" and "$").
// Openhood checks the "OpenhoodScanner" token only. See docs/scanner-policy.md for the policy.

export interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsGroup {
  /** Lowercase product tokens from the group's User-agent lines. */
  agents: string[];
  rules: RobotsRule[];
}

const MAX_LINES = 10_000;

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | undefined;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/).slice(0, MAX_LINES)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      // Consecutive User-agent lines share one group; a new one after a rule starts a new group.
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      // "OpenhoodScanner/1.0" and "OpenhoodScanner" both name the product token "openhoodscanner".
      current.agents.push((value.split('/')[0] ?? '').trim().toLowerCase());
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      // A rule before any User-agent line belongs to no group and is ignored.
      if (current) current.rules.push({ allow: field === 'allow', path: value });
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

/**
 * Pattern match without regular expressions, so a hostile robots.txt cannot cause slow
 * matching. "*" matches any run of characters and a final "$" anchors the end.
 * Returns the number of pattern characters matched (for "longest rule wins"), or -1.
 */
export function matchLength(pattern: string, path: string): number {
  if (pattern === '') return -1;
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const parts = body.split('*');

  // The first segment must be a prefix of the path.
  const first = parts[0] ?? '';
  if (!path.startsWith(first)) return -1;
  let pos = first.length;

  const last = parts.length - 1;
  for (let i = 1; i <= last; i++) {
    const part = parts[i] ?? '';
    if (i === last && anchored) {
      // With a trailing "$" the final segment must be a suffix that starts at or after pos.
      if (path.length - part.length < pos || !path.endsWith(part)) return -1;
      pos = path.length;
    } else {
      const at = path.indexOf(part, pos);
      if (at === -1) return -1;
      pos = at + part.length;
    }
  }
  // No wildcard and a trailing "$" means the path must equal the pattern exactly.
  if (anchored && parts.length === 1 && path !== first) return -1;
  return pattern.length;
}

export interface RobotsVerdict {
  allowed: boolean;
  /** True when a group for the given agent exists (so the wildcard group was not used). */
  groupFound: boolean;
}

function evaluate(groups: RobotsGroup[], agent: string, path: string): RobotsVerdict {
  const matching = groups.filter((g) => g.agents.includes(agent));
  if (matching.length === 0) return { allowed: true, groupFound: false };

  let best = -1;
  let bestAllow = true;
  for (const rule of matching.flatMap((g) => g.rules)) {
    // An empty Disallow means "nothing is disallowed" and has no effect.
    if (rule.path === '') continue;
    const len = matchLength(rule.path, path);
    if (len < 0) continue;
    // Longest pattern wins. On a tie the less restrictive rule (Allow) wins.
    if (len > best || (len === best && rule.allow)) {
      best = len;
      bestAllow = rule.allow;
    }
  }
  return { allowed: best === -1 ? true : bestAllow, groupFound: true };
}

export interface RobotsCheck {
  /** False only when a group that names OpenhoodScanner disallows the path. This one blocks the scan. */
  allowedForScanner: boolean;
  /** True when the "*" group disallows the path. Reported, never blocks the scan. */
  wildcardDisallows: boolean;
}

/** Product token Openhood identifies itself with. */
export const SCANNER_TOKEN = 'openhoodscanner';

export function checkRobots(text: string, pathWithQuery: string): RobotsCheck {
  const groups = parseRobots(text);
  const scanner = evaluate(groups, SCANNER_TOKEN, pathWithQuery);
  const wildcard = evaluate(groups, '*', pathWithQuery);
  return {
    allowedForScanner: scanner.allowed,
    wildcardDisallows: wildcard.groupFound && !wildcard.allowed,
  };
}
