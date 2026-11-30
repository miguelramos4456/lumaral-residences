// Measures the main-thread cost of the deferred 3D boot (long tasks after the first interaction).
import { chromium } from 'playwright';
const url = process.argv[2];
const throttle = +(process.argv[3] || 4);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
await page.addInitScript(() => {
  window.__lt = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ type: 'longtask', buffered: true });
});
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(1000);
const before = await page.evaluate(() => window.__lt.length);
const t0 = Date.now();
await page.mouse.wheel(0, 40);
await page.waitForFunction(() => document.getElementById('stage').classList.contains('is-live'), null, { timeout: 120000 });
const live = Date.now() - t0;
await page.waitForTimeout(1500);
const tasks = await page.evaluate((n) => window.__lt.slice(n), before);
const fps = await page.evaluate(() => new Promise((r) => { let f = 0; const s = performance.now(); const tick = () => { f++; if (performance.now() - s < 2000) requestAnimationFrame(tick); else r(f / 2); }; requestAnimationFrame(tick); }));
console.log(JSON.stringify({ throttle, msToLive: live, longTasks: tasks.length, longestMs: Math.round(Math.max(0, ...tasks)), blockingMs: Math.round(tasks.reduce((a, d) => a + Math.max(0, d - 50), 0)), fpsAfter: fps }));
await b.close();
