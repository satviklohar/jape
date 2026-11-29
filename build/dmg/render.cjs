// Renders build/dmg/background.html to build/dmg-background.png (660×400) and @2x (1320×800).
//   npx electron build/dmg/render.cjs 1 && npx electron build/dmg/render.cjs 2
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.disableHardwareAcceleration();
if (app.dock) app.dock.hide();
app.whenReady().then(async () => {
  {
    const scale = Number(process.argv[2]) === 2 ? 2 : 1;
    const win = new BrowserWindow({ show: false, width: 660 * scale, height: 400 * scale, useContentSize: true, webPreferences: { offscreen: true, zoomFactor: scale } });
    let latest = null;
    win.webContents.on('paint', (_e, _d, img) => { latest = img; });
    await win.loadFile(path.join(__dirname, 'background.html'));
    win.webContents.setZoomFactor(scale);
    await new Promise((r) => setTimeout(r, 800));
    win.webContents.invalidate();
    await new Promise((r) => setTimeout(r, 400));
    const img = latest.crop({ x: 0, y: 0, width: 660 * scale, height: 400 * scale });
    const out = path.join(__dirname, '..', scale === 1 ? 'dmg-background.png' : 'dmg-background@2x.png');
    fs.writeFileSync(out, img.toPNG());
    console.log('wrote', out, JSON.stringify(img.getSize()));
  }
  app.quit();
});
