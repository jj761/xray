// Writing style rules from PLAN.md section 0.8, as a pure function so it can be tested.
// The dash characters are built from code points so this file passes its own check.

const EM_DASH = String.fromCodePoint(0x2014);
const EN_DASH = String.fromCodePoint(0x2013);

export const BANNED_WORDS = [
  'seamless',
  'blazing',
  'cutting-edge',
  'revolutionary',
  'powerful',
  'effortless',
  'game-changing',
  'unlock',
  'supercharge',
  'next-level',
] as const;

export interface Violation {
  file: string;
  line: number;
  message: string;
}

/** Files where marketing words are banned (README, UI copy, committed docs). */
export function bansMarketingWords(file: string): boolean {
  const f = file.replaceAll('\\', '/');
  return f === 'README.md' || f.startsWith('apps/web/src/') || f.startsWith('docs/');
}

export function checkText(file: string, text: string): Violation[] {
  const out: Violation[] = [];
  const checkWords = bansMarketingWords(file);
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (line.includes(EM_DASH) || line.includes(EN_DASH)) {
      out.push({ file, line: i + 1, message: 'contains an em dash or en dash' });
    }
    if (checkWords) {
      const lower = line.toLowerCase();
      for (const word of BANNED_WORDS) {
        if (lower.includes(word)) {
          out.push({ file, line: i + 1, message: `contains banned word "${word}"` });
        }
      }
    }
  });
  return out;
}

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.json',
  '.yml',
  '.yaml',
  '.html',
  '.css',
  '.sql',
  '.txt',
  '.csv',
]);

export function isCheckedFile(file: string): boolean {
  if (file.endsWith('pnpm-lock.yaml')) return false;
  // Benchmark fixtures hold what real sites sent (titles, header values); their text is data.
  if (file.startsWith('bench/detect/fixtures/')) return false;
  // The vendored design kit the landing page loads (MIT, see its LICENSE) keeps its own text.
  if (file.startsWith('apps/web/public/assets/')) return false;
  const dot = file.lastIndexOf('.');
  return dot !== -1 && TEXT_EXTENSIONS.has(file.slice(dot));
}
