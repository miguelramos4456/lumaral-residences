// Dev helper: screenshot the real page at given scroll targets. usage: node scripts/page.mjs <url> <outDir> <w> <h> <sel[:action]>...
import { chromium } from 'playwright';
import fs from 'node:fs';
const [url, out, w, h, ...steps] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const mobile = +w < 700;
const page = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.screenshot({ path: `${out}/${w}-00-first.png` });
await page.click('#enter');
await page.waitForTimeout(700);
await page.screenshot({ path: `${out}/${w}-00b-loading.png` });
await page.waitForFunction(() => document.getElementById('stage').classList.contains('is-live'), null, { timeout: 90000 });
let i = 1;
for (const st of steps) {
  const [sel, action, frac = '0.5'] = st.split(':');
  await page.evaluate(([s, f]) => {
    const el = document.querySelector(s);
    const top = el.getBoundingClientRect().top + scrollY;
    window.scrollTo(0, top + (el.offsetHeight - innerHeight) * +f);
  }, [sel, frac]);
  await page.waitForTimeout(2500);
  if (action === 'pick') { await page.click('#unit-rows tr:nth-child(23) button'); await page.waitForTimeout(2200); }
  if (action === 'inside') { await page.click('#step-inside'); await page.waitForTimeout(3000); }
  if (action === 'day') { await page.click('.lt-opt[data-mode=day]'); await page.waitForTimeout(4500); }
  if (action === 'explore') { await page.click('#hero-explore'); await page.waitForTimeout(3500); }
  if (action === 'station') { await page.click('.st-item[data-st="2"]'); await page.waitForTimeout(4200); }
  if (action === 'bldtag') { await page.locator('.pin--building.is-on').first().click({ force: true }); await page.waitForTimeout(3800); }
  if (action === 'pin') { await page.locator('.pin.is-on').first().click({ force: true }); await page.waitForTimeout(3500); }
  await page.screenshot({ path: `${out}/${w}-${String(i++).padStart(2, '0')}-${sel.replace(/[^a-z]/g, '')}${action ? '-' + action : ''}.png` });
}
await b.close();
