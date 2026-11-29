// Pure geometry and state helpers for the screenshot editor (unit-tested in Node). All
// coordinates are in image pixels — the screenshot's natural resolution — never screen pixels.

export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Tool = 'select' | 'rect' | 'arrow' | 'highlight' | 'text' | 'redact' | 'crop';

export type Shape =
  | { id: string; kind: 'rect'; rect: Rect; color: string; stroke: number }
  | { id: string; kind: 'highlight'; rect: Rect; color: string }
  | { id: string; kind: 'redact'; rect: Rect }
  | { id: string; kind: 'arrow'; from: Point; to: Point; color: string; stroke: number }
  | { id: string; kind: 'text'; at: Point; text: string; color: string; size: number; w: number; h: number };

/** What undo/redo steps through: the annotations and the crop. */
export interface EditorDoc {
  shapes: Shape[];
  crop: Rect | null;
}

export const PALETTE = [
  { name: 'Red', value: '#e5484d' },
  { name: 'Yellow', value: '#ffc53d' },
  { name: 'Green', value: '#30a46c' },
  { name: 'Blue', value: '#0090ff' },
  { name: 'Black', value: '#1b1e25' },
] as const;

/** The rectangle spanned by two points, with positive width and height. */
export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** `r` intersected with `bounds` (may come back with zero size). */
export function clampRect(r: Rect, bounds: Rect): Rect {
  const x1 = Math.max(bounds.x, Math.min(r.x, r.x + r.w));
  const y1 = Math.max(bounds.y, Math.min(r.y, r.y + r.h));
  const x2 = Math.min(bounds.x + bounds.w, Math.max(r.x, r.x + r.w));
  const y2 = Math.min(bounds.y + bounds.h, Math.max(r.y, r.y + r.h));
  return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) };
}

/** Rounds outward to whole pixels. */
export function roundRect(r: Rect): Rect {
  const x = Math.floor(r.x);
  const y = Math.floor(r.y);
  return { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y };
}

/**
 * A crop from a drag between `a` and `b`: normalised (any drag direction), clamped to `bounds`,
 * whole pixels. Null when the result is smaller than `minSize` in either direction.
 */
export function normalizeCrop(a: Point, b: Point, bounds: Rect, minSize = 8): Rect | null {
  const r = roundRect(clampRect(rectFromPoints(a, b), bounds));
  const c = clampRect(r, bounds);
  return c.w >= minSize && c.h >= minSize ? c : null;
}

/** Arrow-head size for a stroke width, never more than 45% of the arrow's length. */
export function arrowHeadSize(stroke: number, length: number): number {
  return Math.min(Math.max(stroke * 4, 10), length * 0.45);
}

/**
 * The three points of an arrow head at `to`, pointing away from `from`: the tip, the two barbs
 * (±28° off the shaft), and where the shaft should stop so it doesn't poke through the tip.
 * Null for a zero-length arrow.
 */
export function arrowHead(from: Point, to: Point, size: number, spread = (28 * Math.PI) / 180): { tip: Point; left: Point; right: Point; base: Point } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return null;
  const angle = Math.atan2(dy, dx);
  const back = angle + Math.PI;
  return {
    tip: { x: to.x, y: to.y },
    left: { x: to.x + size * Math.cos(back - spread), y: to.y + size * Math.sin(back - spread) },
    right: { x: to.x + size * Math.cos(back + spread), y: to.y + size * Math.sin(back + spread) },
    base: { x: to.x - size * Math.cos(spread) * Math.cos(angle), y: to.y - size * Math.cos(spread) * Math.sin(angle) },
  };
}

/**
 * Mosaic block size (image pixels) for redacting a region: big enough that text underneath can't be
 * recovered — at least 12 CSS pixels, around half the region's short side, at most 40 CSS pixels.
 */
export function pixelBlockSize(w: number, h: number, pixelRatio = 1): number {
  const r = Math.max(1, pixelRatio);
  const ideal = Math.round(Math.min(w, h) / 2);
  return Math.max(Math.round(12 * r), Math.min(Math.round(40 * r), ideal));
}

/** How a region splits into mosaic blocks: whole columns/rows, the last ones possibly narrower. */
export function pixelGrid(rect: Rect, block: number): { cols: number; rows: number; block: number; lastW: number; lastH: number } {
  const w = Math.max(0, Math.round(rect.w));
  const h = Math.max(0, Math.round(rect.h));
  const b = Math.max(1, Math.round(block));
  const cols = Math.ceil(w / b);
  const rows = Math.ceil(h / b);
  return { cols, rows, block: b, lastW: cols ? w - (cols - 1) * b : 0, lastH: rows ? h - (rows - 1) * b : 0 };
}

/**
 * The block-average colours of an RGBA buffer (`width`×`height`), one RGBA per block in row order.
 * Used for redaction: every pixel in a block becomes that block's mean, so no detail survives.
 */
export function blockAverages(data: Uint8ClampedArray, width: number, height: number, block: number): Uint8ClampedArray {
  const grid = pixelGrid({ x: 0, y: 0, w: width, h: height }, block);
  const out = new Uint8ClampedArray(grid.cols * grid.rows * 4);
  for (let row = 0; row < grid.rows; row++) {
    const y0 = row * grid.block;
    const y1 = Math.min(height, y0 + grid.block);
    for (let col = 0; col < grid.cols; col++) {
      const x0 = col * grid.block;
      const x1 = Math.min(width, x0 + grid.block);
      let r = 0, g = 0, b = 0, a = 0;
      for (let y = y0; y < y1; y++) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++, i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          a += data[i + 3];
        }
      }
      const n = (y1 - y0) * (x1 - x0) || 1;
      const o = (row * grid.cols + col) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function shapeBounds(s: Shape): Rect {
  switch (s.kind) {
    case 'arrow':
      return rectFromPoints(s.from, s.to);
    case 'text':
      return { x: s.at.x, y: s.at.y, w: s.w, h: s.h };
    default:
      return s.rect;
  }
}

const inside = (p: Point, r: Rect, pad = 0) => p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/** The id of the top-most shape under `p` (within `tolerance` image pixels), or null. */
export function hitTest(shapes: Shape[], p: Point, tolerance: number): string | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    const hit = s.kind === 'arrow' ? distanceToSegment(p, s.from, s.to) <= tolerance + s.stroke / 2 : inside(p, shapeBounds(s), tolerance);
    if (hit) return s.id;
  }
  return null;
}

export function moveShape(s: Shape, dx: number, dy: number): Shape {
  switch (s.kind) {
    case 'arrow':
      return { ...s, from: { x: s.from.x + dx, y: s.from.y + dy }, to: { x: s.to.x + dx, y: s.to.y + dy } };
    case 'text':
      return { ...s, at: { x: s.at.x + dx, y: s.at.y + dy } };
    default:
      return { ...s, rect: { ...s.rect, x: s.rect.x + dx, y: s.rect.y + dy } };
  }
}

/**
 * The zoom (CSS pixels per image pixel) that fits the image in the available space. Tall images
 * (full-page captures) fit the width and scroll; nothing is enlarged past `maxZoom`.
 */
export function fitZoom(imgW: number, imgH: number, availW: number, availH: number, maxZoom: number): number {
  if (imgW <= 0 || imgH <= 0 || availW <= 0 || availH <= 0) return 1;
  const byWidth = availW / imgW;
  const byBoth = Math.min(byWidth, availH / imgH);
  // "Tall" = much taller, for its width, than the window: a full-page capture, not a screen.
  const tall = imgH / imgW > (availH / availW) * 2;
  return Math.min(maxZoom, tall ? byWidth : byBoth);
}

// ---------- undo / redo ----------

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}
const HISTORY_LIMIT = 100;

export const historyOf = <T,>(present: T): History<T> => ({ past: [], present, future: [] });
export function commit<T>(h: History<T>, next: T): History<T> {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}
export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}
export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}

// ---------- file name ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** "Screenshot example.com 2026-11-28 at 14.05.09.png" (the main process sanitizes it again). */
export function screenshotFileName(url: string, date: Date): string {
  let site = '';
  try {
    site = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    site = '';
  }
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}.${pad(date.getMinutes())}.${pad(date.getSeconds())}`;
  return `Screenshot ${site ? `${site} ` : ''}${day} at ${time}.png`;
}
