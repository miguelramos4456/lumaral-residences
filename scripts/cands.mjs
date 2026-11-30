import { chromium } from 'playwright';
import fs from 'node:fs';
const [base, out, json] = process.argv.slice(2);
const cands = JSON.parse(fs.readFileSync(json, 'utf8'));
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 800, height: 500 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(base + '?shot=hero' + (process.argv[5] ? '&' + process.argv[5] : ''), { waitUntil: 'load' });
await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 120000 });
await page.addStyleTag({ content: 'header,main,footer,.loader,.stage-still,.stage-shade,#labels{display:none!important}' });
for (const c of cands) {
  await page.evaluate((c) => { const w = window.__world; w.light(c.mode || 'sunset'); if (c.room) w.room(c.room); else if (c.pose) w.pose(c.pose); else w.set(c.p, c.t); }, c);
  await page.waitForTimeout(600);
  const d = await page.evaluate(() => window.__world.capture('image/png'));
  fs.writeFileSync(`${out}/${c.n}.png`, Buffer.from(d.split(',')[1], 'base64'));
}
await b.close();
