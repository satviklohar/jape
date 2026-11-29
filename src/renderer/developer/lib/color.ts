// Colour parsing and conversion between hex, rgb() and hsl().

export interface Rgba {
  r: number; // 0–255
  g: number;
  b: number;
  a: number; // 0–1
}
export interface Hsl {
  h: number; // 0–360
  s: number; // 0–100
  l: number; // 0–100
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;

export function rgbToHsl({ r, g, b }: Rgba): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: round(h, 1), s: round(s * 100, 1), l: round(l * 100, 1) };
}

export function hslToRgb({ h, s, l }: Hsl, a = 1): Rgba {
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  const [r1, g1, b1] = hn < 60 ? [c, x, 0] : hn < 120 ? [x, c, 0] : hn < 180 ? [0, c, x] : hn < 240 ? [0, x, c] : hn < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r1 + m) * 255), g: Math.round((g1 + m) * 255), b: Math.round((b1 + m) * 255), a };
}

const hex2 = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');

export const toHex = (c: Rgba): string => `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.a < 1 ? hex2(c.a * 255) : ''}`;
export const toRgbString = (c: Rgba): string => (c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${round(c.a, 3)})` : `rgb(${c.r}, ${c.g}, ${c.b})`);
export function toHslString(c: Rgba): string {
  const { h, s, l } = rgbToHsl(c);
  return c.a < 1 ? `hsla(${h}, ${s}%, ${l}%, ${round(c.a, 3)})` : `hsl(${h}, ${s}%, ${l}%)`;
}

/** Number or percentage → 0–255 channel. */
function channel(part: string): number {
  const n = parseFloat(part);
  if (Number.isNaN(n)) throw new Error(`"${part}" isn't a number.`);
  return clamp(part.endsWith('%') ? (n / 100) * 255 : n, 0, 255);
}
function alpha(part: string | undefined): number {
  if (part === undefined) return 1;
  const n = parseFloat(part);
  if (Number.isNaN(n)) throw new Error(`"${part}" isn't a valid alpha.`);
  return clamp(part.endsWith('%') ? n / 100 : n, 0, 1);
}

/** Accepts #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba() and hsl()/hsla() (comma or space syntax). */
export function parseColor(input: string): Rgba {
  const text = input.trim().toLowerCase();
  if (!text) throw new Error('Enter a colour.');
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((ch) => ch + ch).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? round(n(6) / 255, 3) : 1 };
  }
  const fn = /^(rgba?|hsla?)\(\s*([^)]*)\)$/.exec(text);
  if (fn) {
    const parts = fn[2].split(/\s*[,/]\s*|\s+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) throw new Error(`${fn[1]}() needs 3 values (plus an optional alpha).`);
    if (fn[1].startsWith('rgb')) return { r: Math.round(channel(parts[0])), g: Math.round(channel(parts[1])), b: Math.round(channel(parts[2])), a: alpha(parts[3]) };
    const h = parseFloat(parts[0]);
    const s = parseFloat(parts[1]);
    const l = parseFloat(parts[2]);
    if ([h, s, l].some(Number.isNaN)) throw new Error('hsl() values must be numbers, e.g. hsl(210, 50%, 40%).');
    return hslToRgb({ h, s, l }, alpha(parts[3]));
  }
  throw new Error('Use a hex colour (#3b82f6), rgb(59, 130, 246) or hsl(217, 91%, 60%).');
}
