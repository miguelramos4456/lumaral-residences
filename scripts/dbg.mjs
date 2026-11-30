import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 400, height: 250 } });
p.on('console', (m) => console.log('[c]', m.type(), m.text().slice(0, 400)));
await p.goto(process.argv[2], { waitUntil: 'load' });
await p.waitForFunction(() => window.__shotReady === true, null, { timeout: 120000 });
await b.close();
