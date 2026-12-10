import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { checkText, isCheckedFile, type Violation } from './text-rules.js';

// Tracked files plus untracked files that are not ignored. Local-only files are listed in
// .git/info/exclude, so --exclude-standard leaves them out.
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  // A tracked file deleted in the working tree (not yet committed) has nothing to check.
  .filter((f) => f !== '' && isCheckedFile(f) && existsSync(f));

const violations: Violation[] = [];
for (const file of files) {
  violations.push(...checkText(file, readFileSync(file, 'utf8')));
}

for (const v of violations) console.error(`${v.file}:${v.line}: ${v.message}`);
if (violations.length > 0) {
  console.error(`${violations.length} text rule violation(s)`);
  process.exit(1);
}
console.log(`text rules ok (${files.length} files)`);
