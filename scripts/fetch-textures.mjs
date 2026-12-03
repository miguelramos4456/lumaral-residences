// Download the master scene's PBR texture sets (CC0, Poly Haven) into blender/textures/pbr/<id>/ (gitignored).
//   <id>/diff.jpg  <id>/rough.jpg  <id>/nor.jpg (OpenGL)  [<id>/disp.jpg for sets whose relief carries joints]
// usage: node scripts/fetch-textures.mjs [--res=2k|4k] [ids...]   (skips files already present with the right md5)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// id -> what it is in the scene (blender/build_world.py material library); disp: height map used as bump
export const SETS = {
  white_stucco: { use: 'façade render' },
  white_stucco_02: { use: 'garden and boundary walls' },
  white_plaster_02: { use: 'interior walls, soffits' },
  interior_tiles: { use: 'apartment and terrace floors (large-format porcelain)', disp: true },
  patio_tiles: { use: 'plaza, paths, pool surround, copings', disp: true },
  wood_floor_deck: { use: 'pool deck, roof deck (teak)', disp: true },
  rounded_square_tiled_wall: { use: 'pool basin mosaic', disp: true },
  sandy_gravel: { use: 'gravel in planting beds' },
  wood_chips: { use: 'mulch in planting beds' },
  forest_ground_05: { use: 'soil' },
  leafy_grass: { use: 'lawns (texture under the grass geometry)' },
  clean_asphalt: { use: 'road and drive' },
  rough_concrete: { use: 'roofs, plant rooms, kerbs' },
};
const MAPS = { Diffuse: 'diff', Rough: 'rough', nor_gl: 'nor', Displacement: 'disp' };

const args = process.argv.slice(2);
const RES = args.find((a) => a.startsWith('--res='))?.slice(6) ?? '2k';
const only = args.filter((a) => !a.startsWith('--'));
const OUT = 'blender/textures/pbr';
const UA = { 'User-Agent': 'texture-fetch/1.0' };

const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
let got = 0, kept = 0, bytes = 0;
for (const [id, s] of Object.entries(SETS)) {
  if (only.length && !only.includes(id)) continue;
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json();
  fs.mkdirSync(path.join(OUT, id), { recursive: true });
  for (const [key, short] of Object.entries(MAPS)) {
    if (short === 'disp' && !s.disp) continue;
    const f = files[key]?.[RES]?.jpg;
    if (!f) { console.warn(`${id}: no ${key} at ${RES}`); continue; }
    const dest = path.join(OUT, id, `${short}.jpg`);
    if (fs.existsSync(dest) && md5(dest) === f.md5) { kept++; continue; }
    const buf = Buffer.from(await (await fetch(f.url, { headers: UA })).arrayBuffer());
    if (crypto.createHash('md5').update(buf).digest('hex') !== f.md5) throw new Error(`${id} ${key}: md5 mismatch`);
    fs.writeFileSync(dest, buf); got++; bytes += buf.length;
  }
  console.log(`${id.padEnd(28)} ${s.use}`);
}
console.log(`${got} downloaded (${(bytes / 1048576).toFixed(1)} MB), ${kept} already present -> ${OUT}`);
