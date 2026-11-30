// Dev helper: trace console, crashes and asset loading of a page for ~45 s.
import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 800, height: 500 } });
const t0 = Date.now();
const ts = () => ((Date.now() - t0) / 1000).toFixed(1);
const watch = /(scene\/|textures\/|world|three|gsap|lenis)/;
p.on('console', (m) => console.log(ts(), m.type(), m.text().slice(0, 300)));
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
p.on('crash', () => console.log('CRASH at', ts()));
p.on('requestfailed', (r) => console.log('REQFAIL', r.url()));
p.on('requestfinished', (r) => { const u = r.url(); if (watch.test(u)) console.log(ts(), 'GOT', u.split('lumaral-residences/')[1]?.slice(0, 80)); });
await p.goto(process.argv[2], { waitUntil: 'load' });
await new Promise((r) => setTimeout(r, 45000));
console.log('ready?', await p.evaluate(() => window.__shotReady).catch((e) => 'eval failed ' + e.message));
await b.close();
