# Jape promo video

An 18-second motion-design promo for Jape, in 9:16 (Reels, Stories, Shorts, TikTok) and 4:5
(Instagram feed). Every frame is drawn by `promo.html` from the time alone, so the render
is exact and repeatable.

| File | What it is |
| --- | --- |
| `promo.html` | The animation. Open it in a browser to preview it in real time (click to restart). |
| `render.cjs` | Renders it frame by frame in a hidden window and encodes `out/jape-promo-<format>.mp4`. |
| `assets/` | Real screenshots of Jape for Android and macOS. |

```sh
npx electron video/render.cjs                       # → video/out/jape-promo-reel.mp4  1080×1920 (Reels, Stories, Shorts, TikTok)
npx electron video/render.cjs --format feed         # → video/out/jape-promo-feed.mp4  1080×1350 (4:5 Instagram feed post)
npx electron video/render.cjs --stills 0.5          # → video/out/stills-reel/*.png, one every 0.5 s, for checking
```

Both are Instagram-ready MP4s: H.264 High, 30 fps, a silent AAC audio track, and the index at the
front of the file. In the 9:16 version all text stays out of the top ~240 px and bottom ~420 px,
where Instagram draws its header, caption and buttons.

Encoding needs ffmpeg. The script uses the one from the `imageio-ffmpeg` Python package
(`python3 -m pip install --user imageio-ffmpeg`), or set `FFMPEG=/path/to/ffmpeg`.

**Scenes** (times in `S` in `promo.html`): Introducing → 3D logo → phone with a "45 ads & trackers
blocked" card → colour cuts "Your calm, private browser." → "Tabs, your way." with group pills →
"Built for work." on the desktop app → blocked counter → end card.

The video has no soundtrack. Add music in any editor (CapCut, iMovie, Canva); the cuts in the colour
scene land every 0.625 s, which is 96 BPM.
