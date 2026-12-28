import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// mmdb-lib is a CommonJS module; Vitest smooths over how Node loads those, so load the package
// the way the worker does.
it('loads under plain Node', () => {
  const out = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      "const g = await import('@openhood/geo'); console.log(typeof g.openDbip, g.loadCdnLists().ranges.length);",
    ],
    { cwd: join(dirname(fileURLToPath(import.meta.url)), '..'), encoding: 'utf8' },
  );
  expect(out.trim()).toBe('function 3');
});
