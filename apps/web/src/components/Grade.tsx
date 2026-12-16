import type { Letter } from '../lib/report.js';

/** A grade letter in a box. No grade is a dashed box with a question mark. */
export function GradeMark({ grade, large = false }: { grade: Letter | null; large?: boolean }) {
  const size = large ? 'text-lg min-w-9 h-9' : '';
  if (grade === null) {
    return (
      <span className={`grade grade-none ${size}`} role="img" aria-label="No grade">
        ?
      </span>
    );
  }
  return (
    <span className={`grade ${size}`} role="img" aria-label={`Grade ${grade}`}>
      {grade}
    </span>
  );
}
