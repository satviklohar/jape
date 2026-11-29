import { describe, expect, it } from 'vitest';
import {
  arrowHead,
  arrowHeadSize,
  blockAverages,
  clampRect,
  commit,
  distanceToSegment,
  fitZoom,
  historyOf,
  hitTest,
  moveShape,
  normalizeCrop,
  pixelBlockSize,
  pixelGrid,
  rectFromPoints,
  redo,
  screenshotFileName,
  undo,
  type Shape,
} from '../src/renderer/tools/screenshot/geometry';

const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

describe('arrow geometry', () => {
  it('puts the barbs behind the tip, symmetric about the shaft', () => {
    const h = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 20, Math.PI / 6)!;
    expect(h.tip).toEqual({ x: 100, y: 0 });
    close(h.left.x, 100 - 20 * Math.cos(Math.PI / 6));
    close(h.right.x, h.left.x);
    close(h.left.y, -h.right.y);
    close(Math.abs(h.left.y), 20 * Math.sin(Math.PI / 6));
    // The shaft stops at the middle of the barbs.
    close(h.base.x, (h.left.x + h.right.x) / 2);
    close(h.base.y, 0);
  });

  it('follows the arrow direction', () => {
    const h = arrowHead({ x: 0, y: 0 }, { x: 0, y: 50 }, 10)!;
    expect(h.left.y).toBeLessThan(50);
    expect(h.right.y).toBeLessThan(50);
    close(h.base.x, 0);
  });

  it('has no head for a zero-length arrow, and heads never swallow short arrows', () => {
    expect(arrowHead({ x: 5, y: 5 }, { x: 5, y: 5 }, 10)).toBeNull();
    expect(arrowHeadSize(4, 1000)).toBe(16);
    expect(arrowHeadSize(1, 1000)).toBe(10);
    expect(arrowHeadSize(4, 20)).toBe(9);
  });
});

describe('rectangles and crop', () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };

  it('normalises drags in any direction', () => {
    expect(rectFromPoints({ x: 50, y: 40 }, { x: 10, y: 5 })).toEqual({ x: 10, y: 5, w: 40, h: 35 });
  });

  it('clamps to bounds', () => {
    expect(clampRect({ x: -20, y: 90, w: 50, h: 50 }, bounds)).toEqual({ x: 0, y: 90, w: 30, h: 10 });
    expect(clampRect({ x: 300, y: 0, w: 10, h: 10 }, bounds)).toEqual({ x: 300, y: 0, w: 0, h: 10 });
  });

  it('crops to whole pixels inside the image, or nothing when too small', () => {
    expect(normalizeCrop({ x: 150.4, y: 80.6 }, { x: 10.7, y: -10 }, bounds)).toEqual({ x: 10, y: 0, w: 141, h: 81 });
    expect(normalizeCrop({ x: 190, y: 10 }, { x: 400, y: 400 }, bounds)).toEqual({ x: 190, y: 10, w: 10, h: 90 });
    expect(normalizeCrop({ x: 10, y: 10 }, { x: 14, y: 90 }, bounds)).toBeNull();
    expect(normalizeCrop({ x: 10, y: 10 }, { x: 10, y: 10 }, bounds, 1)).toBeNull();
  });
});

describe('redaction mosaic', () => {
  it('uses big blocks: at least 12 CSS px, at most 40, about half the short side', () => {
    expect(pixelBlockSize(400, 20)).toBe(12);
    expect(pixelBlockSize(400, 60)).toBe(30);
    expect(pixelBlockSize(1000, 1000)).toBe(40);
    expect(pixelBlockSize(400, 40, 2)).toBe(24);
    expect(pixelBlockSize(2000, 2000, 2)).toBe(80);
  });

  it('splits a region into whole blocks with a narrower last row/column', () => {
    expect(pixelGrid({ x: 0, y: 0, w: 100, h: 30 }, 24)).toEqual({ cols: 5, rows: 2, block: 24, lastW: 4, lastH: 6 });
    expect(pixelGrid({ x: 5, y: 5, w: 48, h: 24 }, 24)).toEqual({ cols: 2, rows: 1, block: 24, lastW: 24, lastH: 24 });
    expect(pixelGrid({ x: 0, y: 0, w: 0, h: 10 }, 8)).toMatchObject({ cols: 0, rows: 2 });
  });

  it('replaces each block with its mean colour', () => {
    // 3×2 image, block 2: blocks are [cols 0-1] and [col 2].
    const px = (r: number) => [r, 0, 0, 255];
    const data = new Uint8ClampedArray([...px(0), ...px(100), ...px(50), ...px(200), ...px(100), ...px(70)]);
    const avg = blockAverages(data, 3, 2, 2);
    expect(Array.from(avg)).toEqual([100, 0, 0, 255, 60, 0, 0, 255]);
  });
});

describe('selection and moving', () => {
  const shapes: Shape[] = [
    { id: 'a', kind: 'rect', rect: { x: 10, y: 10, w: 50, h: 50 }, color: '#f00', stroke: 3 },
    { id: 'b', kind: 'arrow', from: { x: 0, y: 100 }, to: { x: 100, y: 100 }, color: '#f00', stroke: 4 },
    { id: 'c', kind: 'rect', rect: { x: 40, y: 40, w: 50, h: 50 }, color: '#f00', stroke: 3 },
  ];

  it('hits the top-most shape, arrows by distance to the shaft', () => {
    expect(hitTest(shapes, { x: 45, y: 45 }, 2)).toBe('c');
    expect(hitTest(shapes, { x: 15, y: 15 }, 2)).toBe('a');
    expect(hitTest(shapes, { x: 50, y: 104 }, 2)).toBe('b');
    expect(hitTest(shapes, { x: 150, y: 150 }, 2)).toBeNull();
    expect(distanceToSegment({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(Math.SQRT2 * 5);
  });

  it('moves shapes without mutating them', () => {
    const moved = moveShape(shapes[1], 5, -5);
    expect(moved).toMatchObject({ from: { x: 5, y: 95 }, to: { x: 105, y: 95 } });
    expect(shapes[1]).toMatchObject({ from: { x: 0, y: 100 } });
  });
});

describe('zoom and history', () => {
  it('fits short images entirely and tall ones by width, never past actual size', () => {
    expect(fitZoom(2000, 1000, 1000, 800, 0.5)).toBe(0.5);
    expect(fitZoom(4000, 2000, 1000, 800, 0.5)).toBe(0.25);
    expect(fitZoom(2000, 16000, 1000, 800, 0.5)).toBe(0.5); // full-page: fit width, scroll
    expect(fitZoom(1000, 1000, 500, 250, 1)).toBe(0.25);
  });

  it('undoes and redoes, and a new change clears redo', () => {
    let h = historyOf(0);
    h = commit(h, 1);
    h = commit(h, 2);
    h = undo(h);
    expect(h.present).toBe(1);
    h = redo(h);
    expect(h.present).toBe(2);
    h = undo(undo(h));
    expect(h.present).toBe(0);
    expect(undo(h)).toBe(h);
    h = commit(h, 5);
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
  });
});

describe('file name', () => {
  it('names screenshots after the site and time', () => {
    const d = new Date(2026, 10, 28, 9, 5, 3);
    expect(screenshotFileName('https://www.example.com/a?b', d)).toBe('Screenshot example.com 2026-11-28 at 09.05.03.png');
    expect(screenshotFileName('garbage', d)).toBe('Screenshot 2026-11-28 at 09.05.03.png');
  });
});
