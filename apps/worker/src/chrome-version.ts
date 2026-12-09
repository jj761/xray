// M0 smoke check: launch Chromium with its sandbox ON and print what the browser reports.
// Playwright disables the sandbox by default, so chromiumSandbox: true is set explicitly.
// If the sandbox cannot start (for example the seccomp profile is missing), launch fails loudly.
// As a second check, every running Chrome command line is read and must not contain --no-sandbox.
import { readdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

function chromeCommandLines(): string[] {
  const lines: string[] = [];
  for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    try {
      const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
      if (/chrom/i.test(cmd)) lines.push(cmd);
    } catch {
      // The process exited while we were scanning.
    }
  }
  return lines;
}

const uid = process.getuid?.();
console.log(`running as uid ${uid} (root is 0)`);
if (uid === 0) throw new Error('worker must not run as root');

const browser = await chromium.launch({ chromiumSandbox: true });
try {
  console.log(`chromium ${browser.version()}`);
  const page = await browser.newPage();
  await page.goto('about:blank');
  const lines = chromeCommandLines();
  console.log(`chrome processes found: ${lines.length}`);
  if (lines.length === 0) throw new Error('could not find the Chrome process to inspect');
  if (lines.some((l) => l.includes('--no-sandbox'))) {
    throw new Error('Chrome was started with --no-sandbox');
  }
  console.log('sandbox: on (no --no-sandbox flag, launched with chromiumSandbox: true)');
} finally {
  await browser.close();
}
