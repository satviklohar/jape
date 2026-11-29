// Renders promo.html to an MP4, frame by frame, in a hidden offscreen window.
//   npx electron video/render.cjs                      → video/out/jape-promo-reel.mp4  (1080×1920, Reels/Stories)
//   npx electron video/render.cjs --format feed        → video/out/jape-promo-feed.mp4  (1080×1350, 4:5 feed post)
//   add --stills 0.5 for a PNG every 0.5 s in video/out/stills-<format>/ instead (for checking)
const { app, BrowserWindow } = require('electron');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const format = args.includes('--format') && args[args.indexOf('--format') + 1] === 'feed' ? 'feed' : 'reel';
const W = 1080, H = format === 'feed' ? 1350 : 1920, FPS = 30;
const stillsEvery = args.includes('--stills') ? Number(args[args.indexOf('--stills') + 1] || 1) : 0;
const out = path.join(__dirname, 'out');
const ffmpeg = process.env.FFMPEG || execFileSync('python3', ['-c', 'import imageio_ffmpeg as f; print(f.get_ffmpeg_exe())']).toString().trim();

app.disableHardwareAcceleration();
setTimeout(() => { console.error('render timed out'); app.exit(1); }, 30 * 60 * 1000);
if (app.dock) app.dock.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: W, height: H + 4, useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false } });
  win.webContents.setFrameRate(60);
  await win.loadFile(path.join(__dirname, 'promo.html'), { search: `render&format=${format}` });
  const duration = await win.webContents.executeJavaScript('window.ready.then(() => window.DURATION)');
  // Offscreen windows paint asynchronously, so a paint can still show the previous frame. renderAt
  // draws the frame number into a 4-pixel strip under the picture; a paint is used only when that
  // strip shows this frame's number, and the strip is cropped off.
  let latest = null;
  let count = 0;
  win.webContents.on('paint', (_e, _dirty, image) => { latest = image; count++; });
  const markerOf = (img) => {
    const { width } = img.getSize();
    const bmp = img.toBitmap(); // BGRA
    const o = ((H + 2) * width + 4) * 4;
    return bmp[o + 2] | (bmp[o + 1] << 8);
  };
  let nextId = 1;
  const frame = async (t) => {
    const id = nextId++ & 0xffff;
    await win.webContents.executeJavaScript(`renderAt(${t}, ${id}); 0`);
    win.webContents.invalidate();
    const started = Date.now();
    let seen = -1;
    for (;;) {
      if (count !== seen && latest && latest.getSize().height >= H + 4 && markerOf(latest) === id) break;
      seen = count;
      if (Date.now() - started > 5000) throw new Error(`frame t=${t} never painted`);
      await new Promise((r) => setTimeout(r, 5));
      if (Date.now() - started > 400 && count === seen) win.webContents.invalidate();
    }
    return latest.crop({ x: 0, y: 0, width: W, height: H });
  };
  fs.mkdirSync(out, { recursive: true });

  if (stillsEvery) {
    const dir = path.join(out, `stills-${format}`);
    fs.mkdirSync(dir, { recursive: true });
    for (let t = 0; t < duration; t += stillsEvery) {
      fs.writeFileSync(path.join(dir, `t${t.toFixed(2).padStart(5, '0')}.png`), (await frame(t)).toPNG());
    }
    console.log('stills in', dir);
    app.quit();
    return;
  }

  const file = path.join(out, `jape-promo-${format}.mp4`);
  // Instagram-friendly MP4: H.264 High, yuv420p, 30 fps, a silent AAC track (some apps reject video
  // without audio), and the index at the front (+faststart).
  const enc = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
    '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-map', '0:v', '-map', '1:a', '-shortest',
    '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', '17', '-maxrate', '14M', '-bufsize', '28M', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] });
  const total = Math.round(duration * FPS);
  const started = Date.now();
  for (let i = 0; i < total; i++) {
    const bmp = (await frame(i / FPS)).toBitmap();
    if (!enc.stdin.write(bmp)) await new Promise((r) => enc.stdin.once('drain', r));
    if (i % 60 === 0) console.log(`frame ${i}/${total}  ${((Date.now() - started) / 1000).toFixed(0)}s`);
  }
  enc.stdin.end();
  await new Promise((r) => enc.on('close', r));
  console.log('wrote', file);
  app.quit();
});
