// Places text labels along a time axis so that no two labels touch.
//
// Each label belongs to a point on the axis. It is drawn to the right of its point, or to the
// left when it would run past the end. Labels are taken in order of position and each goes on the
// first row where it clears the previous label by `gap` pixels. When more rows would be needed
// than allowed, the result is null and the caller shows the names as a list instead. The widths
// are measured in the browser, so the placement is redone whenever the font, the zoom or the
// width changes.

export interface LabelInput {
  /** Position of the label's point, in pixels from the start of the axis. */
  x: number;
  /** Measured width of the label text, in pixels. */
  width: number;
}

export interface PlacedLabel {
  /** Left edge of the label box, in pixels. */
  left: number;
  row: number;
  /** True when the label sits to the left of its point. */
  flipped: boolean;
}

export function placeLabels(
  labels: readonly LabelInput[],
  axisWidth: number,
  maxRows: number,
  gap = 8,
): PlacedLabel[] | null {
  const order = labels.map((_, i) => i).sort((a, b) => labels[a]!.x - labels[b]!.x);
  const placed: PlacedLabel[] = new Array<PlacedLabel>(labels.length);
  /** Right edge of the last label on each row. */
  const rowEnds: number[] = [];

  for (const i of order) {
    const { x, width } = labels[i]!;
    const flipped = x + width > axisWidth;
    const left = flipped ? Math.max(0, x - width) : x;
    let row = rowEnds.findIndex((end) => left >= end + gap);
    if (row === -1) {
      if (rowEnds.length >= maxRows) return null;
      row = rowEnds.length;
      rowEnds.push(0);
    }
    rowEnds[row] = left + width;
    placed[i] = { left, row, flipped };
  }
  return placed;
}

/** True when two placed boxes on the same row overlap or sit closer than `gap`. */
export function overlaps(
  a: PlacedLabel & { width: number },
  b: PlacedLabel & { width: number },
  gap = 0,
): boolean {
  if (a.row !== b.row) return false;
  return a.left < b.left + b.width + gap && b.left < a.left + a.width + gap;
}
