// Publish the master scene's web export (blender/export_scene.py -> blender/scene-web/) for the site (public/scene/):
//   *.glb                      -> meshopt-compressed (UVs at 16 bits: they address 4K atlases; the plants' generic
//                                 attributes, pattern and probe index, stay float)
//   textures/*.jpg             -> the PBR photos, copied as they are (byte for byte), and -1k.webp for phones
//   plants' colour images      -> the source models' own images copied as they are; baked ones (.png) lossless .webp
//   static colour bakes        -> lossless .webp (no generation loss over the photos they multiply), -2k.webp for phones
//   terrain                    -> .webp, and -2k.webp for phones
//   light / extra maps, sky    -> .webp at high quality (smooth: they compress well)
//   plants/probes.png          -> lossless .webp (exact light values, read texel by texel)
//   agx-lut.png, instances.bin -> copied as they are
// Files left in the output's folders by earlier exports (kinds since renamed or dropped) are removed.
// usage: node scripts/publish-scene.mjs [--src=blender/scene-web] [--out=public/scene] [--plants]
//   --plants publishes only the plants (after `export_scene.py plants`) into the published scene already in --out
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
const SRC = args.find((a) => a.startsWith('--src='))?.slice(6) ?? 'blender/scene-web';
const OUT = args.find((a) => a.startsWith('--out='))?.slice(6) ?? 'public/scene';
const PLANTS_ONLY = args.includes('--plants');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const gt = (...a) => execFileSync(npx, ['-y', '@gltf-transform/cli@4', ...a], { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', maxBuffer: 64 << 20 });
let M = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
if (PLANTS_ONLY) {
  const pub = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  M = { ...pub, plants: M.plants, instances: M.instances, probes: M.probes };
  for (const k of ['lut', 'static', 'pool', 'terrain', 'sky', 'details', 'detail_sets']) delete M[k];
}
const kept = PLANTS_ONLY ? JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')) : null;
for (const d of ['', 'static', 'terrain', 'plants', 'textures']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

let bytes = 0;
const sizes = {};
const written = new Set();
const done = (f, group) => { const s = fs.statSync(f).size; bytes += s; sizes[group] = (sizes[group] ?? 0) + s; written.add(path.resolve(f)); };
const webp = async (src, dst, group, { q = 88, size, lossless = false } = {}) => {
  let s = sharp(path.join(SRC, src), { limitInputPixels: false });
  if (size) {
    const m = await s.metadata();
    if (m.width > size || m.height > size) s = s.resize({ width: Math.min(size, m.width), height: Math.min(size, m.height), fit: 'inside' });
  }
  await s.webp(lossless ? { lossless: true, effort: 6 } : { quality: q, effort: 5, smartSubsample: true }).toFile(path.join(OUT, dst));
  done(path.join(OUT, dst), group);
  return dst;
};
const meshopt = (src, group) => {
  const dst = path.join(OUT, src);
  gt('meshopt', path.join(SRC, src), dst, '--level', 'medium', '--quantize-texcoord', '16', '--quantize-position', '16');
  done(dst, group);
  return src;
};
const copy = (src, group) => { fs.copyFileSync(path.join(SRC, src), path.join(OUT, src)); done(path.join(OUT, src), group); return src; };
const W = (p) => p.replace(/\.png$/, '.webp');
const W2 = (p) => p.replace(/\.png$/, '-2k.webp');

if (M.lut) copy(M.lut.file, 'lut');
for (const s of Object.values(M.detail_sets ?? {})) {
  const src = s.file;
  s.file = copy(src, 'photos');
  s.file1k = await webp(src, src.replace(/\.jpg$/, '-1k.webp'), 'photos-1k', { q: 90, size: 1024 });
}
for (const [name, g] of Object.entries(M.static ?? {})) {
  meshopt(g.glb, 'static');
  if (g.glass) meshopt(g.glass, 'static');
  const alb = g.albedo;
  g.albedo = await webp(alb, W(alb), 'static', g.albedo_srgb ? { lossless: true } : { q: 88 });
  g.albedo2k = await webp(alb, W2(alb), 'static-2k', { q: 90, size: 2048 });
  for (const k of ['light', 'extra']) {
    const src = g[k];
    g[k] = await webp(src, W(src), 'static', { q: 92 });
    g[k + '2k'] = await webp(src, W2(src), 'static-2k', { q: 90, size: 1024 });
  }
  console.log('static', name);
}
if (M.pool) meshopt(M.pool.glb, 'static');
if (M.terrain) {
  const T = M.terrain;
  meshopt(T.glb, 'terrain');
  if (T.sea) meshopt(T.sea, 'terrain');
  for (const w of T.windows) {
    const src = w.file;
    w.file = await webp(src, W(src), 'terrain', { q: 88 });
    w.file2k = await webp(src, W2(src), 'terrain-2k', { q: 86, size: 2048 });
  }
  if (T.sunvis) T.sunvis.file = await webp(T.sunvis.file, W(T.sunvis.file), 'terrain', { q: 90 });
  console.log('terrain', T.windows.length, 'windows');
}
for (const p of M.plants ?? []) {
  meshopt(p.glb, 'plants');
  if (p.hi) meshopt(p.hi.glb, 'plants-near');
  // an original image goes as it is; a bake (.png) without loss; phones take a 1K copy
  if (p.albedo) {
    const src = p.albedo;
    p.albedo = /\.png$/.test(src) ? await webp(src, W(src), 'plants', p.albedo_srgb ? { lossless: true } : { q: 86 }) : copy(src, 'plants');
    p.albedo1k = await webp(src, src.replace(/\.(png|webp|jpg)$/, '-1k.webp'), 'plants-1k', { q: 90, size: 1024 });
  }
}
if (M.instances) copy(M.instances.file, 'plants');
if (M.probes) M.probes.file = await webp(M.probes.file, W(M.probes.file), 'plants', { lossless: true });
if (M.sky) {
  const src = M.sky.file;
  M.sky.file = await webp(src, W(src), 'sky', { q: 92 });
  M.sky.file2k = await webp(src, W2(src), 'sky-2k', { q: 90, size: 2048 });
}
if (kept) M = { ...kept, plants: M.plants, instances: M.instances, probes: M.probes };
M.version = Date.now().toString(36);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(M));
let stale = 0;
for (const d of PLANTS_ONLY ? ['plants'] : ['static', 'terrain', 'plants', 'textures']) {
  for (const f of fs.readdirSync(path.join(OUT, d))) {
    const full = path.resolve(OUT, d, f);
    if (!written.has(full) && /\.(glb|webp|png|jpg|bin)$/.test(f)) { fs.rmSync(full); stale++; }
  }
}
if (!PLANTS_ONLY) for (const f of fs.readdirSync(OUT)) {
  const full = path.resolve(OUT, f);
  if (!written.has(full) && /\.(webp|png)$/.test(f)) { fs.rmSync(full); stale++; }
}
if (stale) console.log(`removed ${stale} stale files`);
const mb = (b) => (b / 1024 / 1024).toFixed(1) + ' MB';
console.log(Object.entries(sizes).map(([k, v]) => `${k} ${mb(v)}`).join(', '));
console.log(`scene -> ${OUT}: ${mb(bytes)}`);
