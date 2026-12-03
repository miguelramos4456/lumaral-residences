// Publish the Cycles renders (blender/render_views.py) for the website:
//   <view>.png (chapters, viewpoints, rooms)  -> public/renders/<view>.webp (1920 px) + <view>-1280.webp
//   st-*.png                                  -> public/renders/thumb/st-*.webp (viewpoint strip)
//   hero.png                                  -> public/og.jpg (1200 x 630 social preview)
// usage: node scripts/publish-renders.mjs [--src=DIR] [names...]   (default: everything in blender/renders)
//        node scripts/publish-renders.mjs --status                 (only which stills are current, after a rebuild)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
const SRC = args.find((a) => a.startsWith('--src='))?.slice(6) ?? 'blender/renders';
const OUT = 'public/renders';
const only = args.filter((a) => !a.startsWith('--'));
const STATUS = args.includes('--status'); // only refresh src/data/renders.json (after a world rebuild)
for (const d of ['', 'thumb']) fs.mkdirSync(path.join(OUT, d), { recursive: true });
const files = STATUS ? [] : fs.readdirSync(SRC).filter((f) => f.endsWith('.png') && (!only.length || only.includes(f.slice(0, -4))));
let total = 0, n = 0;
const write = async (img, out, w, q, fmt = 'webp') => {
  const s = sharp(img).resize({ width: w, withoutEnlargement: true });
  await (fmt === 'jpg' ? s.jpeg({ quality: q, mozjpeg: true }) : s.webp({ quality: q, effort: 6, smartSubsample: true })).toFile(out);
  total += fs.statSync(out).size; n++;
};
for (const f of files) {
  const name = f.slice(0, -4), src = path.join(SRC, f);
  await write(src, path.join(OUT, `${name}.webp`), 1920, 84);
  await write(src, path.join(OUT, `${name}-1280.webp`), 1280, 82);
  if (name.startsWith('st-')) await write(src, path.join(OUT, 'thumb', `${name}.webp`), 368, 78);
  if (name === 'hero') {
    await sharp(src).resize({ width: 1200, height: 630, fit: 'cover', position: 'centre' }).jpeg({ quality: 84, mozjpeg: true }).toFile('public/og.jpg');
    total += fs.statSync('public/og.jpg').size; n++;
  }
}
console.log(`${files.length} renders -> ${n} files, ${(total / 1024 / 1024).toFixed(1)} MB`);

// Which stills show the current world: rendered after the last world build (blender/out/lumaral.blend).
// Photo mode cross-fades only into these (src/data/renders.json); the other views stay live until re-rendered.
if (SRC === 'blender/renders') {
  const WORLD = 'blender/out/lumaral.blend';
  const built = fs.existsSync(WORLD) ? fs.statSync(WORLD).mtimeMs : 0;
  const current = fs.readdirSync(SRC)
    .filter((f) => f.endsWith('.png') && fs.statSync(path.join(SRC, f)).mtimeMs > built)
    .map((f) => f.slice(0, -4)).sort();
  const note = 'Written by scripts/publish-renders.mjs: the stills rendered after the last world build (photo mode uses only these).';
  fs.writeFileSync('src/data/renders.json', JSON.stringify({ note, current }, null, 1) + '\n');
  console.log(`current stills: ${current.length} (${current.join(' ')})`);
}
