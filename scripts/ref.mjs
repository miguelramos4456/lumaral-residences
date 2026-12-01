// Dev helper: screenshot a reference 3D site and probe its camera interactions.
import { chromium } from 'playwright';
import fs from 'node:fs';
const [url, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const reqs = [];
page.on('request', (r) => { const u = r.url(); if (/\.(js|json|glb|gltf|ktx2|basis|webp|jpg|png|mp4|bin)(\?|$)/.test(u)) reqs.push(u); });
await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(6000);
await page.screenshot({ path: `${out}/01-initial.png` });
// drag horizontally (orbit?)
await page.mouse.move(900, 450);
await page.mouse.down();
for (let i = 0; i < 20; i++) { await page.mouse.move(900 - i * 15, 450, { steps: 2 }); }
await page.mouse.up();
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/02-dragged.png` });
// zoom in
await page.mouse.move(900, 450);
for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(150); }
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/03-zoom-in.png` });
// hover over the building area
await page.mouse.move(800, 420);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/04-hover.png` });
// click into the scene
await page.mouse.click(800, 420);
await page.waitForTimeout(3500);
await page.screenshot({ path: `${out}/05-click.png` });
fs.writeFileSync(`${out}/requests.txt`, reqs.join('\n'));
const title = await page.title();
const canvases = await page.evaluate(() => Array.from(document.querySelectorAll('canvas, video, img')).slice(0, 30).map((e) => `${e.tagName} ${e.width || ''}x${e.height || ''} ${(e.src || '').slice(0, 120)}`));
console.log(title, '\n' + canvases.join('\n'));
await b.close();
