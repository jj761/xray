import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, inlineScriptHashes } from './csp.js';

const hash = (body: string) =>
  `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`;

describe('production content security policy', () => {
  it('hashes inline scripts exactly as written, and skips scripts with a src', () => {
    const body = "\n      document.documentElement.classList.add('m-enter');\n    ";
    const page = `<head><script>${body}</script><script src="/a.js"></script>
      <script type="module" src="/b.js"></script></head>`;
    expect(inlineScriptHashes([page])).toEqual([hash(body)]);
  });

  it('lists a script shared by two pages once and ignores empty ones', () => {
    const page = '<script>a()</script><script>  </script>';
    expect(inlineScriptHashes([page, page])).toEqual([hash('a()')]);
  });

  it('never allows unsafe-inline or unsafe-eval scripts and blocks framing', () => {
    const csp = contentSecurityPolicy(['<script>a()</script>']);
    const script = csp.split('; ').find((d) => d.startsWith('script-src')) ?? '';
    expect(script).toBe(`script-src 'self' ${hash('a()')}`);
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });
});
