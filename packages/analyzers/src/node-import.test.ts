import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Vitest smooths over CommonJS and ESM differences that plain Node does not, so a package can
// pass its tests and still fail to load in the worker. This loads the package the way the worker
// does (Node with tsx) in a child process.

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('loading under plain Node', () => {
  it('imports the analyzers package and its CommonJS dependencies', () => {
    const out = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        "const a = await import('@openhood/analyzers'); console.log(typeof a.speedFromCapture, a.partyOf('https://www.youtube.com/')('https://i.ytimg.com/x.jpg'));",
      ],
      { cwd: pkg, encoding: 'utf8', timeout: 60_000 },
    );
    expect(out.trim()).toBe('function first');
  }, 60_000);
});
