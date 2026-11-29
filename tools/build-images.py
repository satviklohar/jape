#!/usr/bin/env python3
"""Builds the site's screenshots from the app's real smoke-test captures.

Usage:  python3 website/tools/build-images.py <shots-dir>      (ONLY=name1,name2 to rebuild some)
        (shots-dir = the folder JAPE_SMOKE_SHOTS wrote: light-*.png / dark-*.png, 2880x1800)

Every image on the site is a crop/resize of a real capture; nothing is drawn or edited.
Writes WebP files to website/assets/shots/<name>-<theme>-<width>.webp, (og.png is rendered by tools/shoot.cjs --og). Needs Pillow (python3 -m pip install pillow).
"""
import os
import sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)
OUT = os.path.join(SITE, 'assets', 'shots')

FULL = None
WS = (480, 112, 2880, 1612)  # workspace screens without the sidebar and toolbar (2400x1500)

# name, source (without theme prefix), crop box on the 2880x1800 capture, widths, themes
SPECS = [
    ('hero', 'start', FULL, (1280, 2400), ('light', 'dark')),
    ('hero-m', 'start', (920, 240, 2440, 1420), (760, 1520), ('light', 'dark')),
    ('spaces', 'space-editor', (0, 0, 2880, 1800), (960, 1760), ('light', 'dark')),
    ('identities', 'identity-menu', (0, 1000, 1280, 1800), (960, 1280), ('light', 'dark')),
    ('split', 'split', FULL, (960, 1760), ('light', 'dark')),
    ('peek', 'peek', FULL, (960, 1760), ('light', 'dark')),
    ('reader', 'reader', FULL, (960, 1760), ('light',)),
    ('screenshot', 'screenshot', FULL, (960, 1760), ('light', 'dark')),
    ('focus', 'focus-modal', (640, 400, 2240, 1400), (960, 1600), ('light', 'dark')),
    ('panels', 'panels-add', (1280, 0, 2880, 1000), (960, 1600), ('light', 'dark')),
    ('private', 'private-start', (960, 200, 2400, 1100), (800, 1440), ('light', 'dark')),
    ('settings', 'panel-settings-mid', (2092, 110, 2848, 1560), (480, 756), ('light', 'dark')),
    ('passwords', 'passwords-0', (900, 120, 2880, 1470), (960, 1600), ('light', 'dark')),
    ('palette', 'palette', (760, 180, 2120, 1340), (720, 1360), ('light', 'dark')),
    ('downloads', 'panel-downloads-active', (2092, 120, 2860, 940), (480, 800), ('light', 'dark')),
    ('tools', 'tools-menu', (2338, 112, 2878, 1040), (400, 540), ('light', 'dark')),
    ('biz-overview', 'business-0', WS, (960, 1760), ('light', 'dark')),
    ('biz-time', 'business-4', WS, (960,), ('light', 'dark')),
    ('dev-api', 'developer-0', WS, (960, 1760), ('light', 'dark')),
    ('dev-utils', 'developer-2', WS, (960,), ('light', 'dark')),
    ('ai', 'ai-2', WS, (960, 1760), ('light', 'dark')),
]


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('JAPE_SHOTS', '')
    if not src or not os.path.isdir(src):
        sys.exit('Pass the screenshots folder: python3 website/tools/build-images.py <dir>')
    os.makedirs(OUT, exist_ok=True)
    total = 0
    only = set(filter(None, os.environ.get('ONLY', '').split(',')))  # e.g. ONLY=hero,tools
    for name, base, box, widths, themes in SPECS:
        if only and name not in only:
            continue
        for theme in themes:
            path = os.path.join(src, f'{theme}-{base}.png')
            im = Image.open(path).convert('RGB')
            if box:
                im = im.crop(box)
            for w in widths:
                w = min(w, im.width)
                h = round(im.height * w / im.width)
                out = os.path.join(OUT, f'{name}-{theme}-{w}.webp')
                im.resize((w, h), Image.LANCZOS).save(out, 'WEBP', quality=78, method=6)
                total += os.path.getsize(out)
            print(f'{name:14} {theme:5} {im.width}x{im.height}')
    print(f'screenshots: {total / 1e6:.2f} MB')
    android_screenshot()


def android_screenshot():
    """If the Android app's real screenshots exist (android/screenshots/*.png|jpg), convert the first
    (alphabetically) to assets/android/screenshot.webp and point main.js at it; otherwise point
    main.js at nothing, so the site shows the Android feature card and never requests a missing file."""
    import glob
    import re
    shots_dir = os.path.join(os.path.dirname(SITE), 'android', 'screenshots')
    found = sorted(glob.glob(os.path.join(shots_dir, '*.png')) + glob.glob(os.path.join(shots_dir, '*.jp*g')))
    value = 'null'
    if found:
        out_dir = os.path.join(SITE, 'assets', 'android')
        os.makedirs(out_dir, exist_ok=True)
        im = Image.open(found[0]).convert('RGB')
        w = min(720, im.width)
        im.resize((w, round(im.height * w / im.width)), Image.LANCZOS).save(os.path.join(out_dir, 'screenshot.webp'), 'WEBP', quality=82, method=6)
        value = "'assets/android/screenshot.webp'"
        print('android screenshot:', os.path.basename(found[0]))
    else:
        print('android screenshot: none found in android/screenshots/ (feature card shown)')
    js = os.path.join(SITE, 'main.js')
    src = open(js).read()
    new = re.sub(r"screenshot: [^,]+, // @android-screenshot", f"screenshot: {value}, // @android-screenshot", src)
    if new != src:
        open(js, 'w').write(new)


if __name__ == '__main__':
    main()
