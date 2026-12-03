// Side-by-side sheet: the current published stills against the master scene's test renders, one row per shot.
// usage: node scripts/compare-sheet.mjs <afterDir> <out.jpg>
import sharp from 'sharp';

const [afterDir, out] = process.argv.slice(2);
const ROWS = [
  ['Arrival', 'blender/renders/hero.png', `${afterDir}/test-hero.png`],
  ['Amenities: pool', 'blender/renders/pool.png', `${afterDir}/test-pool.png`],
  ['The homes: façade', 'blender/renders/inside.png', `${afterDir}/test-facade.png`],
  ['The views: terrace', 'blender/renders/room-terrace.png', `${afterDir}/test-terrace.png`],
];
const W = 960, H = 540, HEAD = 34;
const label = (t, w) => Buffer.from(`<svg width="${w}" height="${HEAD}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111"/><text x="12" y="23" font-size="18" fill="#eee" font-family="Arial">${t}</text></svg>`);
const tiles = [{ input: label('Current still (live site today)', W), left: 0, top: 0 }, { input: label('Master scene test render', W), left: W, top: 0 }];
for (const [i, [name, before, after]] of ROWS.entries()) {
  const top = HEAD + i * (H + HEAD);
  tiles.push({ input: label(name, W * 2), left: 0, top });
  tiles.push({ input: await sharp(before).resize(W, H, { fit: 'cover' }).toBuffer(), left: 0, top: top + HEAD });
  tiles.push({ input: await sharp(after).resize(W, H, { fit: 'cover' }).toBuffer(), left: W, top: top + HEAD });
}
await sharp({ create: { width: W * 2, height: HEAD + ROWS.length * (H + HEAD), channels: 3, background: '#000' } })
  .composite(tiles).jpeg({ quality: 86 }).toFile(out);
console.log(out);
