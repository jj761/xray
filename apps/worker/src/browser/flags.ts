// Chrome launch settings (PLAN.md sections 6.5 and 10.2).

/**
 * The browser-wide proxy points at a port where nothing listens (the TCP discard port on
 * loopback). Every scan context gets its own proxy, so this one is only a fail-closed default:
 * if any traffic ever escaped the per-context proxy setting, it would go nowhere.
 */
export const DEAD_PROXY = 'http://127.0.0.1:9';

/**
 * Flags for every browser. Playwright adds --proxy-bypass-list=<-loopback> whenever a proxy is
 * set, which stops Chrome from silently sending loopback requests around the proxy; it is
 * listed here too so the intent is visible, and a test proves loopback goes to the proxy.
 */
export const CHROME_FLAGS: readonly string[] = [
  '--proxy-bypass-list=<-loopback>',
  // QUIC is UDP and would not go through an HTTP proxy.
  '--disable-quic',
  // WebRTC may only use UDP through the proxy, which an HTTP proxy cannot carry, so none.
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-background-networking',
  '--dns-prefetch-disable',
  '--disable-features=NetworkPrediction',
  '--no-pings',
  '--disable-sync',
  '--disable-component-update',
  '--disable-domain-reliability',
];

/** Scanner identity appended to the stock browser User-Agent (PLAN.md section 6.6). */
export const scannerSuffix = (domain: string): string =>
  `OpenhoodScanner/1.0 (+https://${domain}/scanner)`;

/**
 * Phone User-Agent built from the stock desktop one: same browser product and version, in the
 * reduced Android format Chrome itself sends, plus the scanner suffix.
 */
export function phoneUserAgent(desktopUa: string): string {
  const m = /(HeadlessChrome|Chrome)\/([\d.]+)/.exec(desktopUa);
  const product = m ? `${m[1]}/${m[2]}` : 'Chrome/0';
  const suffix = desktopUa.includes('OpenhoodScanner')
    ? desktopUa.slice(desktopUa.indexOf('OpenhoodScanner'))
    : '';
  return `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ${product} Mobile Safari/537.36 ${suffix}`.trim();
}
