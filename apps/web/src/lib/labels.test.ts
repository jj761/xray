import { describe, expect, it } from 'vitest';
import { overlaps, placeLabels, type LabelInput } from './labels.js';

function noOverlaps(labels: LabelInput[], axis: number, maxRows: number, gap = 8) {
  const placed = placeLabels(labels, axis, maxRows, gap);
  expect(placed).not.toBeNull();
  const boxes = placed!.map((p, i) => ({ ...p, width: labels[i]!.width }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect(overlaps(boxes[i]!, boxes[j]!, gap - 0.001)).toBe(false);
    }
    expect(boxes[i]!.left).toBeGreaterThanOrEqual(0);
    expect(boxes[i]!.left + boxes[i]!.width).toBeLessThanOrEqual(axis);
  }
  return placed!;
}

describe('placeLabels', () => {
  it('keeps far apart labels on one row', () => {
    const placed = noOverlaps(
      [
        { x: 0, width: 40 },
        { x: 100, width: 40 },
      ],
      400,
      3,
    );
    expect(placed.map((p) => p.row)).toEqual([0, 0]);
  });

  it('moves a label that would touch a neighbour to the first row where it fits', () => {
    const placed = noOverlaps(
      [
        { x: 0, width: 80 },
        { x: 50, width: 40 },
        { x: 85, width: 30 },
        { x: 100, width: 30 },
      ],
      400,
      3,
    );
    // 85 is within the gap of both earlier labels; 100 clears the first row again.
    expect(placed.map((p) => p.row)).toEqual([0, 1, 2, 0]);
  });

  it('places the labels of the sample report without overlap at desktop and zoomed widths', () => {
    // Positions as shares of the axis and rough widths of the tracker names at 13 px.
    const names: Array<[number, number]> = [
      [0.1, 34],
      [0.16, 41],
      [0.186, 60],
      [0.207, 45],
      [0.329, 55],
      [0.371, 77],
      [0.41, 54],
      [0.44, 29],
      [0.46, 57],
      [0.486, 42],
    ];
    for (const axis of [1200, 900, 600]) {
      noOverlaps(
        names.map(([at, width]) => ({ x: at * axis, width })),
        axis,
        6,
      );
    }
  });

  it('flips a label at the end of the axis to the left of its point', () => {
    const placed = noOverlaps([{ x: 390, width: 60 }], 400, 1);
    expect(placed[0]).toEqual({ left: 330, row: 0, flipped: true });
  });

  it('returns null when the labels need more rows than allowed', () => {
    const crowded = Array.from({ length: 5 }, () => ({ x: 10, width: 50 }));
    expect(placeLabels(crowded, 400, 4)).toBeNull();
    expect(placeLabels(crowded, 400, 5)).not.toBeNull();
  });
});
