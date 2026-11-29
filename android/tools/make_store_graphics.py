#!/usr/bin/env python3
"""
Makes the Play Store graphics in android/store/ from Jape's logo artwork (build/icon.png,
src/ui/logo.svg): the 512x512 app icon (full-bleed square; Google Play rounds the corners) and the
1024x500 feature graphic. Requires Pillow.
"""
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "android", "store")
STOPS = [(0.0, (0xFF, 0x8A, 0x4C)), (0.5, (0xFF, 0x3D, 0x7F)), (1.0, (0x7C, 0x4D, 0xFF))]


def lerp(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def gradient_at(t):
    t = max(0.0, min(1.0, t))
    for (t0, c0), (t1, c1) in zip(STOPS, STOPS[1:]):
        if t <= t1:
            return lerp(c0, c1, (t - t0) / (t1 - t0))
    return STOPS[-1][1]


def brand_square(size):
    """The logo.svg background (diagonal gradient + soft top-left glow) as a full square."""
    small = 256
    img = Image.new("RGB", (small, small))
    px = img.load()
    for y in range(small):
        for x in range(small):
            r, g, b = gradient_at((x + y) / (2 * (small - 1)))
            # radial glow: centre (0.3, 0.2), radius 0.8, white at 35% fading to 0
            dx, dy = x / small - 0.3, y / small - 0.2
            d = (dx * dx + dy * dy) ** 0.5 / 0.8
            a = 0.35 * max(0.0, 1 - d)
            px[x, y] = (round(r + (255 - r) * a), round(g + (255 - g) * a), round(b + (255 - b) * a))
    return img.resize((size, size), Image.BICUBIC)


def glyph(size, scale=1.0):
    """The white "j" from logo.svg on a transparent square, supersampled."""
    ss = 4
    n = size * ss
    u = n / 100.0 * scale
    off = (n - 100 * u) / 2
    im = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(im)
    w = 11 * u

    def p(x, y):
        return (off + x * u, off + y * u)

    # vertical stroke 63,42 -> 63,62
    d.line([p(63, 42), p(63, 62)], fill=255, width=round(w))
    # lower half circle centred (49,62) r=14, from 0 to 180 degrees (downwards)
    cx, cy = p(49, 62)
    r = 14 * u
    d.arc([cx - r - w / 2, cy - r - w / 2, cx + r + w / 2, cy + r + w / 2], 0, 180, fill=255, width=round(w))
    for x, y in ((63, 42), (35, 62)):  # round caps
        ex, ey = p(x, y)
        d.ellipse([ex - w / 2, ey - w / 2, ex + w / 2, ey + w / 2], fill=255)
    dx, dy = p(63, 26)
    d.ellipse([dx - 7 * u, dy - 7 * u, dx + 7 * u, dy + 7 * u], fill=255)
    return im.resize((size, size), Image.LANCZOS)


def icon_512():
    bg = brand_square(512)
    white = Image.new("RGB", (512, 512), (255, 255, 255))
    bg.paste(white, (0, 0), glyph(512))
    bg.save(os.path.join(OUT, "icon-512.png"))


def font(size, bold=False):
    for path in ("/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/Helvetica.ttc", "/Library/Fonts/Arial.ttf"):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size, index=1 if (bold and path.endswith(".ttc")) else 0)
            except OSError:
                continue
    return ImageFont.load_default()


def feature_graphic():
    W, H = 1024, 500
    img = Image.new("RGB", (W, H), (0x11, 0x12, 0x16))
    # soft brand glow behind the mark
    glow = Image.new("RGB", (W, H), (0, 0, 0))
    gm = Image.new("L", (W, H), 0)
    ImageDraw.Draw(gm).ellipse([60, -40, 560, 540], fill=110)
    gm = gm.filter(ImageFilter.GaussianBlur(90))
    glow.paste(brand_square(W).crop((0, 0, W, H)), (0, 0))
    img = Image.composite(glow, img, gm)
    # the app mark
    mark = 220
    tile = brand_square(mark)
    tile.paste(Image.new("RGB", (mark, mark), (255, 255, 255)), (0, 0), glyph(mark))
    mask = Image.new("L", (mark * 4, mark * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, mark * 4 - 1, mark * 4 - 1], radius=int(mark * 4 * 0.23), fill=255)
    img.paste(tile, (120, (H - mark) // 2), mask.resize((mark, mark), Image.LANCZOS))
    d = ImageDraw.Draw(img)
    d.text((400, 150), "Jape", font=font(110, bold=True), fill=(0xE8, 0xE9, 0xEE))
    d.text((404, 285), "Fast. Private. Professional.", font=font(38), fill=(0x98, 0x9D, 0xAB))
    d.text((404, 338), "Ad & tracker blocking · HTTPS-Only · Private tabs", font=font(24), fill=(0x98, 0x9D, 0xAB))
    img.save(os.path.join(OUT, "feature-graphic.png"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    icon_512()
    feature_graphic()
    print("wrote", os.path.join(OUT, "icon-512.png"), "and feature-graphic.png")
