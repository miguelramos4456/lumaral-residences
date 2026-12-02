// High-quality model set for the Blender renders (blender/models/): up to 600k triangles per model,
// 2K textures. The originals (models-src/) total ~70M triangles + 4K maps and do not fit in 16 GB RAM /
// 8 GB VRAM together; at 1920x1080 these versions are visually identical.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const SRC = 'models-src', OUT = 'blender/models', CAP = 600000;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const run = (args, capture = false) => execFileSync(npx, ['-y', '@gltf-transform/cli@4', ...args], { stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'ignore', shell: process.platform === 'win32', maxBuffer: 64 << 20 })?.toString() ?? '';
const tris = (f) => run(['inspect', f, '--format', 'md'], true).split('\n').filter((l) => /\|\s*TRIANGLES\s*\|/.test(l)).reduce((s, l) => s + +l.split('|')[5].replace(/[^0-9]/g, ''), 0);
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(SRC).filter((x) => x.endsWith('.glb'))) {
  const src = path.join(SRC, f), out = path.join(OUT, f);
  const t = tris(src);
  const args = ['optimize', src, out, '--compress', 'false', '--texture-compress', 'webp', '--texture-size', '2048', '--instance', 'false', '--join', 'true', '--flatten', 'true'];
  if (t > CAP) args.push('--simplify', 'true', '--simplify-ratio', (CAP / t).toFixed(4), '--simplify-error', '0.01', '--simplify-lock-border', 'false');
  else args.push('--simplify', 'false');
  run(args);
  console.log(`${f}: ${t} -> ${tris(out)} tris, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
}
