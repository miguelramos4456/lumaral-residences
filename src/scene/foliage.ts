import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/* Organic low-poly foliage. Every lobe is a noise-displaced icosphere with per-vertex colour:
   darker underneath and towards the core (fake self-shadowing / AO), lighter and warmer at the
   sun-facing tips. That gradient is what makes stylised vegetation read as real at a distance. */

const hash = (n: number) => {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

function noise3(x: number, y: number, z: number, seed: number) {
  return (
    Math.sin(x * 2.1 + seed) * Math.cos(y * 1.7 + seed * 1.3) * 0.5 +
    Math.sin(z * 2.6 + x * 0.7 + seed * 0.7) * 0.35 +
    Math.sin((x + y + z) * 4.3 + seed * 2.1) * 0.15
  );
}

export function colorize(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

export function ensureIndexed(g: THREE.BufferGeometry) {
  if (g.index) return g;
  g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  return g;
}

/** One foliage lobe. `dark`/`light` are the core and tip colours. */
export function lobe(r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number,
  dark: THREE.ColorRepresentation, light: THREE.ColorRepresentation, seed: number, detail = 1, rough = 0.28) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const cd = new THREE.Color(dark), cl = new THREE.Color(light);
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const k = 1 + noise3(px * 1.8, py * 1.8, pz * 1.8, seed) * rough;
    pos.setXYZ(i, px * k * r * sx, py * k * r * sy, pz * k * r * sz);
    // light from above and slightly from the sun side, dark underneath
    const t = THREE.MathUtils.clamp(0.5 + py * 0.45 + px * 0.12 + (k - 1) * 1.2 + (hash(seed * 31 + i) - 0.5) * 0.12, 0, 1);
    c.copy(cd).lerp(cl, t);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.translate(x, y, z);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return ensureIndexed(g);
}

/** Washingtonia-style palm: ringed, curved, tapering trunk + 16 drooping, folded fronds. */
export function palmGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const H = 9.5;
  const trunk = new THREE.CylinderGeometry(0.17, 0.33, H, 8, 18, true);
  const pos = trunk.attributes.position as THREE.BufferAttribute;
  const tc = new Float32Array(pos.count * 3);
  const bark = new THREE.Color('#7d6651'), barkHi = new THREE.Color('#a48b6f'), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + H / 2;
    const k = y / H;
    // growth rings: alternate slight bulges and colour bands
    const ring = Math.sin(y * 9.0);
    const bulge = 1 + ring * 0.05;
    pos.setX(i, pos.getX(i) * bulge + k * k * 1.4);
    pos.setZ(i, pos.getZ(i) * bulge);
    pos.setY(i, y);
    c.copy(bark).lerp(barkHi, 0.35 + ring * 0.3 + k * 0.2);
    tc.set([c.r, c.g, c.b], i * 3);
  }
  trunk.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  trunk.computeVertexNormals();
  parts.push(trunk);
  const top = new THREE.Vector3(1.4, H, 0);
  // dead-frond skirt under the crown
  parts.push(lobe(0.55, 1, 1.1, 1, top.x - 0.05, top.y - 0.5, top.z, '#5c4632', '#8a6d4d', 7, 1, 0.2));
  const frondCount = 16;
  const green = new THREE.Color('#4c6a2c'), tip = new THREE.Color('#8fa957'), under = new THREE.Color('#33461f');
  for (let f = 0; f < frondCount; f++) {
    const a = (f / frondCount) * Math.PI * 2 + hash(f) * 0.3;
    const len = 3.2 + hash(f + 4) * 1.3;
    const lift = f % 3 === 0 ? 0.9 : f % 3 === 1 ? 0.25 : -0.3; // three tiers: upright, level, drooping
    const seg = 8;
    const verts: number[] = [];
    const cols: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s <= seg; s++) {
      const t = s / seg;
      const r = t * len;
      const droop = t * lift * 1.6 - t * t * (2.2 - lift);
      const w = Math.sin(Math.min(1, t * 1.25) * Math.PI) * 0.62 + 0.04;
      const fold = w * 0.38; // V-fold along the rib
      const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
      const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
      verts.push(cx - px, droop - fold, cz - pz, cx, droop + 0.06, cz, cx + px, droop - fold, cz + pz);
      c.copy(green).lerp(tip, t * 0.8);
      const e = c.clone().lerp(under, 0.35);
      cols.push(e.r, e.g, e.b, c.r, c.g, c.b, e.r, e.g, e.b);
      if (s < seg) {
        const o = s * 3;
        idx.push(o, o + 3, o + 1, o + 1, o + 3, o + 4, o + 1, o + 4, o + 2, o + 2, o + 4, o + 5);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((verts.length / 3) * 2).fill(0), 2));
    g.setIndex(idx);
    g.translate(top.x, top.y, top.z);
    g.computeVertexNormals();
    parts.push(g);
  }
  return mergeGeometries(parts.map((p) => { if (!p.attributes.uv) p.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(p.attributes.position.count * 2).fill(0), 2)); if (!p.attributes.normal) p.computeVertexNormals(); return ensureIndexed(p); }))!;
}

/** Olive: twisted, forking trunk and a loose silvery-green crown of several lobes. */
export function oliveGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const t1 = colorize(new THREE.CylinderGeometry(0.13, 0.28, 1.6, 7).translate(0, 0.8, 0).rotateZ(0.12), '#6b5a47');
  const t2 = colorize(new THREE.CylinderGeometry(0.08, 0.14, 1.4, 6).rotateZ(-0.6).translate(0.45, 2.0, 0.1), '#6b5a47');
  const t3 = colorize(new THREE.CylinderGeometry(0.07, 0.12, 1.3, 6).rotateZ(0.7).rotateY(1.2).translate(-0.35, 2.0, -0.2), '#6b5a47');
  parts.push(t1, t2, t3);
  const dark = '#56603f', light = '#a3ac84';
  parts.push(lobe(1.2, 1.3, 0.75, 1.2, 0, 2.9, 0, dark, light, 1));
  parts.push(lobe(0.9, 1.2, 0.7, 1.1, 0.95, 2.7, 0.4, dark, light, 2));
  parts.push(lobe(0.85, 1.2, 0.7, 1.1, -0.9, 2.65, -0.3, dark, light, 3));
  parts.push(lobe(0.7, 1.2, 0.7, 1.1, 0.2, 3.45, -0.6, dark, light, 4));
  parts.push(lobe(0.65, 1.2, 0.7, 1.1, -0.3, 3.3, 0.8, dark, light, 5));
  return mergeGeometries(parts.map(ensureIndexed))!;
}

/** Italian cypress: tall flame shape built from stacked, slightly offset lobes. */
export function cypressGeometry() {
  const parts: THREE.BufferGeometry[] = [colorize(new THREE.CylinderGeometry(0.1, 0.16, 1.2, 6).translate(0, 0.6, 0), '#5e4c3a')];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const r = 0.95 * (1 - t * 0.78) + 0.12;
    parts.push(lobe(r, 1, 1.35, 1, (hash(i) - 0.5) * 0.15, 1.6 + t * 7.4, (hash(i + 9) - 0.5) * 0.15, '#26341d', '#5a6f3b', i + 20, 1, 0.22));
  }
  return mergeGeometries(parts.map(ensureIndexed))!;
}

/** Garden shrub: a clump of 3–4 lobes. Variants: clipped evergreen, lavender, rosemary, bougainvillea. */
export function shrubGeometry(kind: 'green' | 'lavender' | 'rosemary' | 'bougain') {
  const pal = {
    green: ['#33452a', '#6d8a4a'],
    lavender: ['#4b4a6b', '#a594c9'],
    rosemary: ['#3a4a36', '#7f9273'],
    bougain: ['#5a2b44', '#d0558f'],
  }[kind];
  const parts: THREE.BufferGeometry[] = [];
  const seedBase = { green: 40, lavender: 50, rosemary: 60, bougain: 70 }[kind];
  parts.push(lobe(0.62, 1.15, 0.8, 1.1, 0, 0.45, 0, pal[0], pal[1], seedBase + 1));
  parts.push(lobe(0.45, 1.1, 0.8, 1, 0.5, 0.35, 0.2, pal[0], pal[1], seedBase + 2));
  parts.push(lobe(0.42, 1.1, 0.8, 1, -0.45, 0.33, -0.2, pal[0], pal[1], seedBase + 3));
  if (kind === 'bougain' || kind === 'green') {
    // a few green leaves through the flowering mass
    parts.push(lobe(0.38, 1.1, 0.8, 1, 0.1, 0.62, -0.42, '#2f4024', '#5f7a3e', seedBase + 4));
  }
  return mergeGeometries(parts.map(ensureIndexed))!;
}

/** Umbrella (stone) pine for the hillside. */
export function stonePineGeometry() {
  const parts: THREE.BufferGeometry[] = [
    colorize(new THREE.CylinderGeometry(0.24, 0.4, 6.2, 6).translate(0, 3.1, 0).rotateZ(0.05), '#6a5644'),
    colorize(new THREE.CylinderGeometry(0.09, 0.15, 2.4, 5).rotateZ(0.75).translate(0.95, 5.7, 0), '#6a5644'),
  ];
  const dark = '#2e3d22', light = '#6f8247';
  parts.push(lobe(2.6, 1.3, 0.42, 1.3, 0, 7.1, 0, dark, light, 81, 1, 0.3));
  parts.push(lobe(1.9, 1.3, 0.45, 1.3, 1.8, 6.8, 0.7, dark, light, 82, 1, 0.3));
  parts.push(lobe(1.9, 1.3, 0.45, 1.3, -1.6, 6.9, -0.6, dark, light, 83, 1, 0.3));
  parts.push(lobe(1.6, 1.3, 0.45, 1.3, 0.3, 7.6, 1.6, dark, light, 84, 1, 0.3));
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
}

/** Maquis bush for the hills (single displaced lobe, cheap). */
export function scrubGeometry() {
  return lobe(1, 1.3, 0.62, 1.2, 0, 0.25, 0, '#2c3a20', '#6e7a46', 90, 1, 0.35);
}
