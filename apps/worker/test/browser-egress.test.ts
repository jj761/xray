// Lighthouse SSRF cases from PLAN.md section 6.8, written as named todo tests so the list
// cannot shrink; milestone M5 fills them in. The browser cases live in
// browser-egress.browser.test.ts and run in the worker test image.
import { describe, it } from 'vitest';

describe('SSRF: lighthouse egress', () => {
  it.todo('blocks the same hostile page when it is run through the Lighthouse worker');
  it.todo('makes no network connection from the Lighthouse Node process outside the proxy');
});
