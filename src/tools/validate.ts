// Pure checks for the page tools' main-process handlers (unit-tested in tests/tools-main.test.ts).
// Everything here takes renderer input, so it assumes nothing about its shape.

export const PNG_PREFIX = 'data:image/png;base64,';
/** Largest image we copy or save: 40 MB of PNG. */
export const MAX_PNG_BYTES = 40 * 1024 * 1024;
/** Tallest full-page capture, in image pixels (beyond this Chromium and the editor struggle). */
export const MAX_CAPTURE_PIXELS_TALL = 16000;
/** Widest full-page capture, in image pixels. */
export const MAX_CAPTURE_PIXELS_WIDE = 8000;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Decodes a PNG data URL into bytes, or throws a readable error. */
export function decodePngDataUrl(dataUrl: unknown): Buffer {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) throw new Error('That isn’t a PNG image.');
  const b64 = dataUrl.slice(PNG_PREFIX.length);
  // base64 is 4 chars per 3 bytes; check the size before decoding anything.
  if (b64.length > Math.ceil(MAX_PNG_BYTES / 3) * 4) throw new Error('The image is too large (over 40 MB).');
  if (b64.length === 0 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('That isn’t a valid PNG image.');
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length > MAX_PNG_BYTES) throw new Error('The image is too large (over 40 MB).');
  if (bytes.length < 24 || PNG_MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('That isn’t a valid PNG image.');
  return bytes;
}

export function isPngDataUrl(dataUrl: unknown): boolean {
  try {
    decodePngDataUrl(dataUrl);
    return true;
  } catch {
    return false;
  }
}

/** Width and height from a PNG's IHDR chunk (no decoding). */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24) return { width: 0, height: 0 };
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/**
 * A safe file name for a screenshot: no path separators, control characters or characters
 * Windows/macOS reject; no leading dots; at most 120 characters; always ends in .png.
 */
export function sanitizeFileName(name: unknown, fallback = 'Screenshot'): string {
  let base = typeof name === 'string' ? name : '';
  base = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  base = base.replace(/\.png$/i, '').replace(/^[.\s-]+/, '').replace(/[.\s]+$/, '');
  if (RESERVED.test(base)) base = `_${base}`;
  if (base.length > 120) base = base.slice(0, 120).trim();
  if (!base) base = fallback;
  return `${base}.png`;
}

export interface LayoutMetrics {
  cssContentSize?: { width: number; height: number };
  contentSize?: { width: number; height: number };
  cssLayoutViewport?: { clientWidth: number; clientHeight: number };
  layoutViewport?: { clientWidth: number; clientHeight: number };
}

export interface FullPageClip {
  /** CSS pixels, for Page.captureScreenshot. */
  clip: { x: number; y: number; width: number; height: number; scale: number };
  /** True when the page was taller (or wider) than we capture. */
  cut: boolean;
  /** Expected image size in pixels. */
  pixelWidth: number;
  pixelHeight: number;
  pixelRatio: number;
}

/**
 * From Page.getLayoutMetrics, the clip that captures the whole page, capped so the image is at
 * most MAX_CAPTURE_PIXELS_TALL × MAX_CAPTURE_PIXELS_WIDE pixels (`cut` says when it was capped).
 */
export function computeFullPageClip(m: LayoutMetrics, maxTall = MAX_CAPTURE_PIXELS_TALL, maxWide = MAX_CAPTURE_PIXELS_WIDE): FullPageClip {
  const css = m.cssContentSize ?? m.contentSize;
  const viewport = m.cssLayoutViewport ?? m.layoutViewport;
  const cssWidth = Math.max(1, Math.ceil(Math.max(css?.width ?? 0, viewport?.clientWidth ?? 0)));
  const cssHeight = Math.max(1, Math.ceil(Math.max(css?.height ?? 0, viewport?.clientHeight ?? 0)));
  // contentSize is in device pixels, cssContentSize in CSS pixels: their ratio is the zoom × DPR.
  let ratio = m.contentSize && m.cssContentSize && m.cssContentSize.width > 0 ? m.contentSize.width / m.cssContentSize.width : 1;
  if (!Number.isFinite(ratio) || ratio <= 0) ratio = 1;
  ratio = Math.min(4, Math.max(0.25, Math.round(ratio * 100) / 100));
  const maxCssH = Math.floor(maxTall / ratio);
  const maxCssW = Math.floor(maxWide / ratio);
  const height = Math.min(cssHeight, maxCssH);
  const width = Math.min(cssWidth, maxCssW);
  return {
    clip: { x: 0, y: 0, width, height, scale: 1 },
    cut: height < cssHeight || width < cssWidth,
    pixelWidth: Math.round(width * ratio),
    pixelHeight: Math.round(height * ratio),
    pixelRatio: ratio,
  };
}

/** Validates a webContents id from the renderer. */
export function isValidWcId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0;
}
