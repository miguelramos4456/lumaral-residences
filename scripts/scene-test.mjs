// Dev check of the live master scene (src/scene/world.ts): loads the page, waits for the scene and its plants, then
// scrolls to the middle of every chapter's hold and captures it, with what the renderer drew (calls, triangles).
// usage: node scripts/scene-test.mjs <url> <outDir> [w h] [--chapters=hero,pool] [--between]
//   --between also captures the middle of each flight between chapters; --raw hides everything but the scene
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flags = argv.filter((a) => a.startsWith('--'));
const [url, out, w = '1440', h = '810'] = argv.filter((a) => !a.startsWith('--'));
const only = flags.find((f) => f.startsWith('--chapters='))?.slice(11).split(',');
const between = flags.includes('--between');
const raw = flags.includes('--raw');   // the scene alone: page UI, scrims and grain hidden
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--use-angle=d3d11'] });
const mobile = +w < 700;
const page = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`[console.${m.type()}]`, m.text().slice(0, 400)); });
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
await page.click('#enter');
await page.waitForFunction(() => window.__world?.state?.(), null, { timeout: 180000 });
const s0 = await page.evaluate(() => window.__world.state());
console.log(`scene up in ${((Date.now() - t0) / 1000).toFixed(1)}s`, JSON.stringify(s0));
if (!s0.webgl) { console.log('not the live scene (fallback to the stills)'); await b.close(); process.exit(1); }
await page.evaluate(() => window.__world.plants?.());
console.log(`plants in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const gl = await page.evaluate(() => {
  const c = document.querySelector('canvas.scene'); const g = c?.getContext('webgl2');
  const e = g?.getExtension('WEBGL_debug_renderer_info');
  return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
console.log('gpu:', gl);
const names = ['hero', 'location', 'homes', 'inside', 'pool', 'gardens', 'gym', 'parking', 'garage', 'register'];
const keys = await page.evaluate(() => window.__world.keys());
// raw: only the scene's canvas (opacity, not visibility: animated panels set their own visibility)
if (raw) await page.addStyleTag({ content: 'body > *:not(#stage), #stage > *:not(canvas.scene) { opacity: 0 !important; } #stage::before, #stage::after { display: none !important; }' });
const shots = [];
names.forEach((n, i) => {
  if (!keys[i * 2 + 1]) return;
  if (!only || only.includes(n)) shots.push([n, (keys[i * 2][0] + keys[i * 2 + 1][0]) / 2]);
  if (between && keys[i * 2 + 2]) shots.push([`${n}-to-${names[i + 1]}`, (keys[i * 2 + 1][0] + keys[i * 2 + 2][0]) / 2]);
});
for (const [n, y] of shots) {
  await page.evaluate((yy) => window.scrollTo(0, yy), Math.round(y));
  // the scrub glides for ~1 s; wait until the camera settles
  let last = -1;
  for (let k = 0; k < 40; k++) {
    await page.waitForTimeout(150);
    const f = await page.evaluate(() => window.__world.state().frame);
    if (Math.abs(f - last) < 0.01) break;
    last = f;
  }
  await page.waitForTimeout(250);
  const s = await page.evaluate(() => window.__world.state());
  await page.screenshot({ path: path.join(out, `${n}.png`) });
  console.log(n.padEnd(22), `frame ${s.frame.toFixed(1)}`.padEnd(12), `calls ${s.calls}`, `tris ${(s.tris / 1e6).toFixed(2)}M`, `active ${s.active}`, s.pinsOn.length ? `pins ${s.pinsOn.join(',')}` : '');
}
// frame time while flying: scroll steadily through one flight and count frames
const fps = await page.evaluate(async () => {
  const k = window.__world.keys();
  const y0 = k[1][0], y1 = k[2][0];
  let frames = 0; const t = performance.now();
  await new Promise((res) => {
    const step = () => {
      frames++;
      const p = (performance.now() - t) / 3000;
      window.scrollTo(0, y0 + (y1 - y0) * Math.min(1, p));
      if (p < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
  return frames / ((performance.now() - t) / 1000);
});
console.log(`fps while flying (headless): ${fps.toFixed(1)}`);
await b.close();
