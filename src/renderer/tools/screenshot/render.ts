import { arrowHead, arrowHeadSize, blockAverages, clampRect, pixelBlockSize, pixelGrid, roundRect, shapeBounds, type EditorDoc, type Rect, type Shape } from './geometry';

// Draws the screenshot and its annotations onto a canvas. The same code paints the on-screen
// editor (scaled, scrolled) and the exported PNG (1:1 at the image's natural resolution), so what
// you see is what you save.

export interface View {
  /** Image coordinate shown at the canvas's top-left corner. */
  originX: number;
  originY: number;
  /** Canvas pixels per image pixel. */
  scale: number;
}

const TEXT_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif';
export const TEXT_LINE = 1.25;
export const textFont = (size: number) => `600 ${size}px ${TEXT_FONT}`;

let measureCtx: CanvasRenderingContext2D | null = null;
/** Size of a (multi-line) text annotation in image pixels. */
export function measureText(text: string, size: number): { w: number; h: number } {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  const lines = text.split('\n');
  let w = 0;
  if (measureCtx) {
    measureCtx.font = textFont(size);
    for (const line of lines) w = Math.max(w, measureCtx.measureText(line).width);
  } else {
    w = Math.max(...lines.map((l) => l.length)) * size * 0.6;
  }
  return { w: Math.ceil(w + size * 0.2), h: Math.ceil(lines.length * size * TEXT_LINE) };
}

/** Pixelated copies of redacted regions, computed once per region. */
export class MosaicCache {
  private cache = new Map<string, HTMLCanvasElement>();
  constructor(private image: CanvasImageSource & { width: number; height: number }, private pixelRatio: number) {}

  get(rect: Rect): { canvas: HTMLCanvasElement; region: Rect; block: number } | null {
    const region = roundRect(clampRect(rect, { x: 0, y: 0, w: this.image.width, h: this.image.height }));
    if (region.w < 1 || region.h < 1) return null;
    const block = pixelBlockSize(region.w, region.h, this.pixelRatio);
    const key = `${region.x},${region.y},${region.w},${region.h},${block}`;
    let canvas = this.cache.get(key);
    if (!canvas) {
      canvas = this.compute(region, block);
      this.cache.set(key, canvas);
      if (this.cache.size > 48) this.cache.delete(this.cache.keys().next().value as string);
    }
    return { canvas, region, block };
  }

  private compute(region: Rect, block: number): HTMLCanvasElement {
    const src = document.createElement('canvas');
    src.width = region.w;
    src.height = region.h;
    const sctx = src.getContext('2d', { willReadFrequently: true })!;
    sctx.fillStyle = '#ffffff'; // same white backdrop as the export, so redaction colours match
    sctx.fillRect(0, 0, region.w, region.h);
    sctx.drawImage(this.image, -region.x, -region.y);
    const data = sctx.getImageData(0, 0, region.w, region.h).data;
    const grid = pixelGrid(region, block);
    const avg = blockAverages(data, region.w, region.h, block);
    src.width = 0; // free it
    const out = document.createElement('canvas');
    out.width = grid.cols;
    out.height = grid.rows;
    const octx = out.getContext('2d')!;
    const img = octx.createImageData(grid.cols, grid.rows);
    img.data.set(avg);
    octx.putImageData(img, 0, 0);
    return out;
  }

  clear(): void {
    this.cache.clear();
  }
}

export interface SceneOptions {
  image: CanvasImageSource & { width: number; height: number };
  doc: EditorDoc;
  view: View;
  mosaics: MosaicCache;
  pixelRatio: number;
  /** Shape being drawn right now (not yet in the doc). */
  draft?: Shape | null;
  selectedId?: string | null;
  /** Crop being chosen: everything outside is dimmed (editor only). */
  pendingCrop?: Rect | null;
  /** Hide the shape being edited as text. */
  hiddenId?: string | null;
}

export function drawScene(ctx: CanvasRenderingContext2D, o: SceneOptions): void {
  const { image, doc, view } = o;
  const bounds = doc.crop ?? { x: 0, y: 0, w: image.width, h: image.height };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(view.scale, 0, 0, view.scale, -view.originX * view.scale, -view.originY * view.scale);

  ctx.save();
  ctx.beginPath();
  ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Pages without their own background capture as transparent; browsers show them on white, and
  // so does the screenshot (otherwise pasted images look broken).
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
  ctx.drawImage(image, 0, 0);

  // Redactions first, so they only ever hide the page, never other annotations.
  const shapes = o.draft ? [...doc.shapes, o.draft] : doc.shapes;
  for (const s of shapes) if (s.kind === 'redact' && s.id !== o.hiddenId) drawRedaction(ctx, s.rect, o.mosaics, s === o.draft);
  for (const s of shapes) if (s.kind !== 'redact' && s.id !== o.hiddenId) drawShape(ctx, s, o.pixelRatio);
  ctx.restore();

  const selected = o.selectedId ? doc.shapes.find((s) => s.id === o.selectedId) : null;
  if (selected) {
    const b = shapeBounds(selected);
    const pad = 4 / view.scale;
    ctx.save();
    ctx.lineWidth = 1.5 / view.scale;
    ctx.setLineDash([5 / view.scale, 4 / view.scale]);
    ctx.strokeStyle = '#2563eb';
    ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.restore();
  }

  if (o.pendingCrop) {
    const c = o.pendingCrop;
    ctx.save();
    ctx.fillStyle = 'rgba(10, 12, 18, 0.55)';
    ctx.beginPath();
    ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.rect(c.x, c.y, c.w, c.h);
    ctx.fill('evenodd');
    ctx.lineWidth = 1.5 / view.scale;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(c.x, c.y, c.w, c.h);
    // Rule-of-thirds guides.
    ctx.lineWidth = 1 / view.scale;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    for (const f of [1 / 3, 2 / 3]) {
      ctx.moveTo(c.x + c.w * f, c.y);
      ctx.lineTo(c.x + c.w * f, c.y + c.h);
      ctx.moveTo(c.x, c.y + c.h * f);
      ctx.lineTo(c.x + c.w, c.y + c.h * f);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawRedaction(ctx: CanvasRenderingContext2D, rect: Rect, mosaics: MosaicCache, isDraft: boolean) {
  if (isDraft) {
    // Cheap preview while dragging; the real mosaic is computed when you let go.
    const r = rect;
    ctx.save();
    ctx.fillStyle = 'rgba(27, 30, 37, 0.55)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    return;
  }
  const m = mosaics.get(rect);
  if (!m) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(m.region.x, m.region.y, m.region.w, m.region.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(m.canvas, 0, 0, m.canvas.width, m.canvas.height, m.region.x, m.region.y, m.canvas.width * m.block, m.canvas.height * m.block);
  ctx.restore();
}

function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 150;
}

function drawShape(ctx: CanvasRenderingContext2D, s: Shape, pr: number) {
  ctx.save();
  switch (s.kind) {
    case 'rect': {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
      ctx.shadowBlur = 2 * pr;
      ctx.lineJoin = 'round';
      ctx.lineWidth = s.stroke;
      ctx.strokeStyle = s.color;
      const r = s.rect;
      const radius = Math.min(3 * pr, r.w / 2, r.h / 2);
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, radius);
      ctx.stroke();
      break;
    }
    case 'highlight': {
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = s.color;
      ctx.fillRect(s.rect.x, s.rect.y, s.rect.w, s.rect.h);
      break;
    }
    case 'arrow': {
      const len = Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y);
      const head = arrowHead(s.from, s.to, arrowHeadSize(s.stroke, len));
      if (!head) break;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
      ctx.shadowBlur = 2 * pr;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.stroke;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.from.x, s.from.y);
      ctx.lineTo(head.base.x, head.base.y);
      ctx.stroke();
      ctx.lineJoin = 'round';
      ctx.lineWidth = s.stroke * 0.5;
      ctx.beginPath();
      ctx.moveTo(head.tip.x, head.tip.y);
      ctx.lineTo(head.left.x, head.left.y);
      ctx.lineTo(head.right.x, head.right.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'text': {
      ctx.font = textFont(s.size);
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, s.size * 0.2);
      ctx.strokeStyle = isDark(s.color) ? 'rgba(255, 255, 255, 0.92)' : 'rgba(17, 18, 22, 0.85)';
      ctx.fillStyle = s.color;
      const lines = s.text.split('\n');
      lines.forEach((line, i) => {
        const y = s.at.y + i * s.size * TEXT_LINE + s.size * (TEXT_LINE - 1) / 2;
        const x = s.at.x + s.size * 0.1;
        ctx.strokeText(line, x, y);
        ctx.fillText(line, x, y);
      });
      break;
    }
  }
  ctx.restore();
}

/** Flattens the screenshot and annotations at the image's natural resolution (crop applied). */
export async function exportPng(o: { image: CanvasImageSource & { width: number; height: number }; doc: EditorDoc; mosaics: MosaicCache; pixelRatio: number }): Promise<string> {
  const area = o.doc.crop ?? { x: 0, y: 0, w: o.image.width, h: o.image.height };
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(area.w));
  canvas.height = Math.max(1, Math.round(area.h));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Not enough memory to export this image.');
  try {
    drawScene(ctx, { image: o.image, doc: o.doc, mosaics: o.mosaics, pixelRatio: o.pixelRatio, view: { originX: area.x, originY: area.y, scale: 1 } });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Not enough memory to export this image.');
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Couldn’t export the image.'));
      reader.readAsDataURL(blob);
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
