// Compress raw GLBs (e.g. Meshy AI exports) from models-src/ into public/models/.
// usage: npm run models            (all files)
//        npm run models -- palm    (only files whose name contains "palm")
// Uses glTF-Transform: dedupe, weld, simplify to a triangle budget, WebP textures at max 1024 px,
// meshopt compression. Budgets per file keep instanced props light on phones.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'models-src';
const OUT = 'public/models';
// target ratio of triangles to keep (simplify) and max texture size per model
const BUDGET = {
  default: { ratio: 0.5, tex: 1024 },
  'palm.glb': { ratio: 0.25, tex: 1024 },
  'olive-tree.glb': { ratio: 0.25, tex: 1024 },
  'cypress.glb': { ratio: 0.2, tex: 512 },
  'sun-lounger.glb': { ratio: 0.3, tex: 512 },
  'parasol.glb': { ratio: 0.3, tex: 512 },
  'yacht.glb': { ratio: 0.2, tex: 512 },
  'car-hatchback.glb': { ratio: 0.3, tex: 512 },
  'car-suv.glb': { ratio: 0.3, tex: 512 },
  'car-sedan.glb': { ratio: 0.3, tex: 512 },
  'terrace-planter.glb': { ratio: 0.3, tex: 512 },
  'bar-stool.glb': { ratio: 0.3, tex: 512 },
  'pendant-light.glb': { ratio: 0.3, tex: 512 },
  'table-lamp.glb': { ratio: 0.3, tex: 512 },
  'nightstand.glb': { ratio: 0.3, tex: 512 },
};
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2];
const files = fs.existsSync(SRC) ? fs.readdirSync(SRC).filter((f) => f.endsWith('.glb') && (!only || f.includes(only))) : [];
if (!files.length) console.log(`No .glb files in ${SRC}/ — put Meshy exports there with the exact names from MESHY_PROMPTS.md.`);
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
for (const f of files) {
  const b = BUDGET[f] || BUDGET.default;
  const src = path.join(SRC, f);
  const out = path.join(OUT, f);
  const before = fs.statSync(src).size;
  execFileSync(npx, ['-y', '@gltf-transform/cli@4', 'optimize', src, out,
    '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', String(b.tex),
    '--simplify', 'true', '--simplify-ratio', String(b.ratio), '--simplify-error', '0.002'], { stdio: 'inherit', shell: process.platform === 'win32' });
  console.log(`${f}: ${(before / 1e6).toFixed(1)} MB -> ${(fs.statSync(out).size / 1e6).toFixed(2)} MB`);
}
