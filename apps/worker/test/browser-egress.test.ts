// Browser and Lighthouse SSRF cases from PLAN.md section 6.8. They are written now as named
// todo tests so the list cannot shrink; milestone M3 (browser) and M5 (Lighthouse) fill them in.
// Each case loads a hostile test page and asserts that the target servers saw zero connections
// and that the request appears as blocked in the egress log.
import { describe, it } from 'vitest';

describe('SSRF: browser egress', () => {
  it.todo('blocks an img pointing at the Redis port on loopback');
  it.todo('blocks fetch to the cloud metadata address');
  it.todo('blocks an iframe to the IPv6 loopback address');
  it.todo('blocks a WebSocket to a private address');
  it.todo('blocks a meta refresh to a private address');
  it.todo('records each blocked request in the egress log');
  it.todo('proves Chrome does not bypass the proxy for loopback (proxy-bypass-list flag)');
  it.todo('blocks requests made by a service worker (service workers are disabled)');
});

describe('SSRF: lighthouse egress', () => {
  it.todo('blocks the same hostile page when it is run through the Lighthouse worker');
  it.todo('makes no network connection from the Lighthouse Node process outside the proxy');
});
