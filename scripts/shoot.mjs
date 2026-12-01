// Dev helper: render named camera poses from the live scene and save PNG/WebP files.
// usage: node scripts/shoot.mjs <baseUrl> <outDir> <shot[:mode]>... [--w=1600 --h=1000 --webp]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)]; }));
const [base, out, ...shots] = args.filter((a) => !a.startsWith('--'));
const W = +(flags.w || 1600), H = +(flags.h || 1000);
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const first = shots[0].split(':');
await page.goto(`${base}?shot=${first[0]}&mode=${first[1] || 'sunset'}${flags.q ? '&' + flags.q : ''}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 120000 });
await page.addStyleTag({ content: 'header,main,footer,.loader,.stage-still,.stage-shade{display:none!important} #labels{display:' + (flags.labels ? 'block' : 'none') + '!important}' });
for (const s of shots) {
  const [name, mode = 'sunset', room] = s.split(':');
  await page.evaluate(([n, m, r]) => { const w = window.__world; w.light(m); if (r) w.room(r); else w.pose(n); }, [name, mode, room]);
  await page.waitForTimeout(900);
  const file = path.join(out, `${name}${room ? '-' + room : ''}-${mode}.${flags.webp ? 'webp' : 'png'}`);
  const data = await page.evaluate(([t]) => window.__world.capture(t, 0.8), [flags.webp ? 'image/webp' : 'image/png']);
  fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
  console.log('saved', file, JSON.stringify(await page.evaluate(() => window.__world.info())));
}
await browser.close();
