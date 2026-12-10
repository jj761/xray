import retModule, { types, type Root, type Tokens } from 'ret';

// ret is CommonJS: imported from ESM, its default export is the parser function itself, which
// its type declarations do not describe.
const ret = retModule as unknown as (source: string) => Root;

// Load-time check against catastrophic backtracking (PLAN.md section 11.1). It is the star
// height test that safe-regex2 uses: a pattern is refused when a repetition that can match
// more than once sits inside another one, as in (a+)+ or (\w*)*, because such a pattern can take
// exponential time on a crafted input. Unlike safe-regex2, an optional part ("x?", "{0,1}")
// does not count as a repetition, since it cannot repeat: "^Next\.js ?([\d.]+)?" is safe.
// Back references are refused too (matching them is not linear). The 4 KB input cap in the
// engine bounds whatever this test cannot see.

/** Most repetitions allowed in one pattern. */
const MAX_REPETITIONS = 25;

export function isSafePattern(source: string): boolean {
  let tree: Tokens;
  try {
    tree = ret(source);
  } catch {
    return false;
  }
  let repetitions = 0;
  const walk = (node: Tokens, height: number): boolean => {
    switch (node.type) {
      case types.REFERENCE:
        return false;
      case types.REPETITION: {
        const repeats = node.max > 1;
        if (repeats) {
          repetitions++;
          if (repetitions > MAX_REPETITIONS || height + 1 > 1) return false;
        }
        return walk(node.value, repeats ? height + 1 : height);
      }
      case types.ROOT:
      case types.GROUP: {
        const branches = node.options ?? (node.stack ? [node.stack] : []);
        return branches.every((branch) => branch.every((child) => walk(child, height)));
      }
      default:
        return true;
    }
  };
  return walk(tree, 0);
}
