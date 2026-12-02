// Publish the Blender world export (blender/export_web.py -> blender/web/) for the live site (public/world/):
//   static/*.glb, terrain/terrain.glb  -> meshopt-compressed (UVs kept at 16 bits: they address 4K atlases)
//   *_albedo.png                       -> .webp (full size) + -2k.webp (phones)
//   *_light.png                        -> .webp (lighting is smooth: high quality, no resize)
//   protos/<name>.glb                  -> <name>_0.glb (near), _1.glb (mid), _2.glb (far): simplified, textures 1024/512/256
//   sky.hdr, instances.bin, manifest.json copied (manifest gains the LOD file names)
// usage: node scripts/publish-world.mjs [--src=blender/web] [--only=protos|static|terrain]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
const SRC = args.find((a) => a.startsWith('--src='))?.slice(6) ?? 'blender/web';
const ONLY = args.find((a) => a.startsWith('--only='))?.slice(7);
// --out=DIR builds elsewhere (e.g. public/world-next, swapped in afterwards so the running site keeps working)
const OUT = args.find((a) => a.startsWith('--out='))?.slice(6) ?? 'public/world';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const gt = (...a) => execFileSync(npx, ['-y', '@gltf-transform/cli@4', ...a], { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', maxBuffer: 64 << 20 });
const M = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
for (const d of ['', 'static', 'terrain', 'protos']) fs.mkdirSync(path.join(OUT, d), { recursive: true });
const tmp = path.join(OUT, '.tmp'); fs.mkdirSync(tmp, { recursive: true });
let bytes = 0;
const done = (f) => { bytes += fs.statSync(f).size; };

const webp = async (src, dst, { q = 86, size } = {}) => {
  let s = sharp(src, { limitInputPixels: false });
  if (size) s = s.resize({ width: size, height: size, fit: 'fill' });
  await s.webp({ quality: q, effort: 5, smartSubsample: true }).toFile(dst); done(dst);
};
const meshopt = (src, dst) => { gt('meshopt', src, dst, '--level', 'medium', '--quantize-texcoord', '16', '--quantize-position', '16'); done(dst); };
const rel = (p) => p.replace(/\.png$/, '.webp');

// ---------------------------------------------------------------- baked static geometry + terrain --
if (!ONLY || ONLY === 'static') {
  for (const [name, g] of Object.entries(M.static ?? {})) {
    meshopt(path.join(SRC, g.glb), path.join(OUT, g.glb));
    if (g.live) meshopt(path.join(SRC, g.live), path.join(OUT, g.live));
    if (g.albedo) { // baked (export_web.py --bake)
      await webp(path.join(SRC, g.albedo), path.join(OUT, rel(g.albedo)), { q: 86 });
      await webp(path.join(SRC, g.albedo), path.join(OUT, rel(g.albedo).replace('.webp', '-2k.webp')), { q: 84, size: 2048 });
      await webp(path.join(SRC, g.light), path.join(OUT, rel(g.light)), { q: 92 });
      Object.assign(g, { albedo: rel(g.albedo), light: rel(g.light) });
    }
    console.log('static', name);
  }
  if (M.pool) { meshopt(path.join(SRC, M.pool.glb), path.join(OUT, M.pool.glb)); }
}
if ((!ONLY || ONLY === 'terrain') && M.terrain) {
  const T = M.terrain;
  meshopt(path.join(SRC, T.glb), path.join(OUT, T.glb));
  for (const part of ['near', 'far']) {
    const t = T[part];
    if (!t) continue; // not baked: the terrain carries its colours
    await webp(path.join(SRC, t.albedo), path.join(OUT, rel(t.albedo)), { q: 84 });
    await webp(path.join(SRC, t.albedo), path.join(OUT, rel(t.albedo).replace('.webp', '-2k.webp')), { q: 82, size: 2048 });
    await webp(path.join(SRC, t.light), path.join(OUT, rel(t.light)), { q: 92 });
    Object.assign(t, { albedo: rel(t.albedo), light: rel(t.light) });
  }
  console.log('terrain');
}
// ---------------------------------------------------------------------------- instanced protos --
// target triangles per level (near / mid / far) by kind; textures shrink with distance
const LOD = {
  tree: [24000, 3200, 420], shrub: [9000, 1200, 160], car: [30000, 3000, 500], boat: [20000, 2500, 400],
  prop: [12000, 1600, 300], rock: [320, 320, 120], clump: [0, 0, 0],
};
if (!ONLY || ONLY === 'protos') {
  for (const p of M.protos ?? []) {
    const src = path.join(SRC, p.file);
    const budget = LOD[p.kind] ?? LOD.prop;
    const tris = Math.min(p.tris, budget[0] || p.tris);
    p.lods = [];
    const levels = p.kind === 'clump' ? [1] : [1, budget[1] / tris, budget[2] / tris];
    levels.forEach((ratio, i) => {
      const dst = path.join(OUT, 'protos', `${p.name}_${i}.glb`);
      // furniture, loungers, cars and boats are seen close (terraces, the pool deck): sharper textures than plants
      const tex = (['prop', 'car', 'boat'].includes(p.kind) ? [2048, 1024, 512] : [1024, 512, 256])[i];
      const a = ['optimize', src, dst, '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', String(tex), '--instance', 'false', '--flatten', 'true', '--join', 'true'];
      if (ratio < 0.999) a.push('--simplify', 'true', '--simplify-ratio', String(Math.max(0.002, Math.min(1, ratio))), '--simplify-error', i === 1 ? '0.02' : '0.08');
      else a.push('--simplify', 'false');
      gt(...a);
      done(dst);
      p.lods.push(`protos/${p.name}_${i}.glb`);
    });
    console.log('proto', p.name, p.kind, p.count, 'x', p.lods.length, 'lods');
  }
}
if (fs.existsSync(path.join(SRC, 'instances.bin'))) { fs.copyFileSync(path.join(SRC, 'instances.bin'), path.join(OUT, 'instances.bin')); done(path.join(OUT, 'instances.bin')); }
if (M.sky) { fs.copyFileSync(path.join(SRC, M.sky.file), path.join(OUT, M.sky.file)); done(path.join(OUT, M.sky.file)); }
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(M));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`world -> ${OUT}: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
