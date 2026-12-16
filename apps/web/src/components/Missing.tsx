import type { ReactNode } from 'react';

/**
 * A value that was not measured. It says "not" first and gives the reason in the same line, and
 * is never shown as 0, a dash or an empty cell (honesty rule H3).
 */
export function Missing({ what, reason }: { what?: ReactNode; reason: string }) {
  return (
    <span className="text-muted">
      {what === undefined ? 'Not measured' : what}: {reason}
    </span>
  );
}
