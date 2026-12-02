/* Measure cold-cache live-scene loading against the already-running Vite server.
   Usage: node scripts/loadcost.mjs [label] [--gpu]
   Without --gpu the page renders in software (SwiftShader): the bytes and timings hold, the fps does not. */
import { chromium } from 'playwright';

const GPU = process.argv.includes('--gpu');
const browser = await chromium.launch({ headless: true, channel: 'chrome',
  args: GPU ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
const errors = [];
let firstBytes = 0, allBytes = 0, firstAt = null;
const urls = new Map(), sizes = [];
cdp.on('Network.requestWillBeSent', (e) => urls.set(e.requestId, e.request.url));
cdp.on('Network.loadingFinished', (e) => {
  allBytes += e.encodedDataLength;
  sizes.push({ url: (urls.get(e.requestId) || '?').replace(/^https?:\/\/[^/]+/, ''), kb: Math.round(e.encodedDataLength / 1024), first: firstAt === null });
});
await page.exposeBinding('__loadcostFirst', () => { if (firstAt === null) { firstAt = Date.now(); firstBytes = allBytes; } });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => {
  window.__loadcost = { draw: null, raf: [] };
  const mark = () => { if (window.__loadcost.draw === null && document.querySelector('canvas.live')) { window.__loadcost.draw = performance.now(); window.__loadcostFirst(); } };
  for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
    for (const key of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const old = proto[key]; if (old) proto[key] = function (...args) { mark(); return old.apply(this, args); };
    }
  }
});
const started = Date.now();
// --url=... measures another server, e.g. a production build: npm run build && npx vite preview (port 4173)
const URL_ = process.argv.find((a) => a.startsWith('--url='))?.slice(6) ?? 'http://localhost:5173/lumaral-residences/';
await page.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 120000 });
const introBytes = allBytes;
await page.click('#enter'); // the tour (and the 3D world) loads when the visitor engages
await page.waitForFunction(() => window.__loadcost?.draw !== null, { timeout: 120000 });
if (firstAt === null) { firstAt = Date.now(); firstBytes = allBytes; }
const firstMs = await page.evaluate(() => window.__loadcost.draw);
const fps = await page.evaluate(() => new Promise((resolve) => {
  let n = 0, start = 0;
  const loop = (t) => { if (!start) start = t; if (t - start >= 5000) resolve(Math.round(n * 1000 / (t - start) * 10) / 10); else { n++; requestAnimationFrame(loop); } };
  requestAnimationFrame(loop);
}));
// Let idle prefetch and the finer LOD queue settle, including delayed requests.
await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(12000); // also covers the idle-prefetch timeout if the page stays busy
await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
const result = { label: process.argv[2] || 'run', gpu: GPU, introBytes, firstSceneMs: Math.round(firstMs), firstBytes, fullyLoadedBytes: allBytes, heroFps5s: fps, elapsedMs: Date.now() - started, errors };
console.log(JSON.stringify(result, null, 2));
if (process.argv.includes('--files')) { // the largest downloads before the first scene frame
  for (const s of sizes.filter((x) => x.first).sort((a, b) => b.kb - a.kb).slice(0, 25)) console.log(String(s.kb).padStart(7), 'KB', s.url);
}
await browser.close();
