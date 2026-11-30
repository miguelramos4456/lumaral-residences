import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLATEAU, heightAt, coastZ, makePoolMaterial } from './env';
import { Kit, M, type Mats } from './kit';

const Y = PLATEAU;

function colorize(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Stylised palm: bent tapered trunk + drooping fronds, one geometry with vertex colours. */
export function palmGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const H = 9;
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, H, 6, 8, true);
  const pos = trunk.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + H / 2;
    const k = y / H;
    pos.setX(i, pos.getX(i) + k * k * 1.3);
    pos.setY(i, y);
  }
  trunk.computeVertexNormals();
  parts.push(colorize(trunk, '#8b7058'));
  const top = new THREE.Vector3(1.3, H, 0);
  const frondCount = 9;
  for (let f = 0; f < frondCount; f++) {
    const a = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.2;
    const len = 3.6 + (f % 3) * 0.4;
    const seg = 6;
    const verts: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s <= seg; s++) {
      const t = s / seg;
      const r = t * len;
      const droop = -t * t * 2.0 + t * 0.6;
      const w = Math.sin(t * Math.PI) * 0.55 + 0.05;
      const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
      const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
      verts.push(cx - px, droop - 0.12 * w, cz - pz, cx, droop + 0.12, cz, cx + px, droop - 0.12 * w, cz + pz);
      if (s < seg) {
        const o = s * 3;
        idx.push(o, o + 3, o + 1, o + 1, o + 3, o + 4, o + 1, o + 4, o + 2, o + 2, o + 4, o + 5);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((verts.length / 3) * 2).fill(0), 2));
    g.setIndex(idx);
    g.translate(top.x, top.y, top.z);
    g.computeVertexNormals();
    parts.push(colorize(g, f % 2 ? '#5f7a3c' : '#6f8a44'));
  }
  const nut = new THREE.IcosahedronGeometry(0.45, 0);
  nut.translate(top.x, top.y - 0.2, top.z);
  parts.push(colorize(nut, '#6b5a3a'));
  return mergeGeometries(parts.map(ensureIndexed))!;
}

function ensureIndexed(g: THREE.BufferGeometry) {
  if (g.index) return g;
  const n = g.attributes.position.count;
  g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

export function oliveGeometry() {
  const trunk = colorize(new THREE.CylinderGeometry(0.14, 0.24, 2.0, 5).translate(0, 1, 0), '#7a6650');
  const c1 = colorize(new THREE.IcosahedronGeometry(1.6, 0).scale(1.2, 0.8, 1.1).translate(0, 2.6, 0), '#8a9466');
  const c2 = colorize(new THREE.IcosahedronGeometry(1.1, 0).scale(1.1, 0.8, 1).translate(0.9, 3.1, 0.3), '#97a173');
  return mergeGeometries([trunk, c1, c2].map(ensureIndexed))!;
}

export interface SiteResult {
  group: THREE.Group;
  poolCentre: THREE.Vector3;
  gymCentre: THREE.Vector3;
  parkingCentre: THREE.Vector3;
  gardenCentre: THREE.Vector3;
  palmSlots: THREE.Matrix4[];
}

export function buildSite(mats: Mats, lowEnd: boolean): SiteResult {
  const group = new THREE.Group();
  group.name = 'site';
  const kit = new Kit();
  const I = new THREE.Matrix4();

  // paving across the site + boundary wall
  kit.box('path', I, 176, 0.12, 128, 0, Y + 0.04, 0);
  for (const [w, d, x, z] of [
    [176, 0.6, 0, 64], [176, 0.6, 0, -64], [0.6, 128, 88, 0], [0.6, 128, -88, 0],
  ] as const) kit.box('render', I, w || 0.6, 1.1, d || 0.6, x, Y + 0.55, z);

  // lawns
  const lawns: [number, number, number, number][] = [
    [-50, 34, 62, 22], [50, 34, 62, 22], [-62, 54, 44, 14], [62, 54, 44, 14], [0, 55, 24, 10],
    [-26, -40, 30, 14], [70, -38, 26, 22], [-72, -40, 22, 22],
  ];
  for (const [x, z, w, d] of lawns) kit.box('lawn', I, w, 0.16, d, x, Y + 0.1, z);
  // paths down to the beach gate
  kit.box('path', I, 4, 0.2, 40, 0, Y + 0.12, 44);
  kit.box('path', I, 120, 0.2, 3.2, 0, Y + 0.13, 45);

  // ---------------- Pool ----------------
  const poolC = new THREE.Vector3(0, Y, 20);
  kit.box('deck', I, 46, 0.3, 19, poolC.x, Y + 0.16, poolC.z);
  kit.box('white', I, 26.4, 0.34, 10.4, poolC.x, Y + 0.18, poolC.z); // coping
  const poolWater = new THREE.Mesh(new THREE.PlaneGeometry(25, 9).rotateX(-Math.PI / 2), makePoolMaterial());
  poolWater.position.set(poolC.x, Y + 0.37, poolC.z);
  poolWater.name = 'pool';
  group.add(poolWater);
  // loungers + parasols
  const loungerSpots: [number, number, number][] = [];
  for (let i = 0; i < 8; i++) loungerSpots.push([poolC.x - 18 + i * 1.6 + (i > 3 ? 4.6 : 0), poolC.z + 7.2, 0]);
  for (let i = 0; i < 6; i++) loungerSpots.push([poolC.x - 6 + i * 2.2, poolC.z - 7.3, Math.PI]);
  for (const [x, z, r] of loungerSpots) {
    kit.box('white', I, 0.7, 0.3, 1.9, x, Y + 0.5, z, r);
    kit.box('white', I, 0.7, 0.7, 0.12, x, Y + 0.75, z + (r ? 0.9 : -0.9) * 1, r, r ? 0.5 : -0.5);
  }
  const parasol = new THREE.ConeGeometry(1.8, 0.7, 10, 1, true);
  for (const [x, z] of [[-15.5, 28], [-10, 28], [9, 28], [14.5, 28], [-1, 12.5]] as const) {
    kit.box('dark', I, 0.07, 2.6, 0.07, x, Y + 1.6, z);
    kit.shape('canvas', I, parasol, x, Y + 3.0, z);
  }
  // pool bar/cabana
  kit.box('render', I, 7, 3, 4, 19, Y + 1.8, 14);
  kit.box('wood', I, 8, 0.25, 5, 19, Y + 3.4, 14);

  // ---------------- Gym pavilion ----------------
  const gymC = new THREE.Vector3(36, Y, 36);
  const G = M({ x: gymC.x, y: Y, z: gymC.z }, -0.16);
  kit.box('stone', G, 16, 0.4, 10, 0, 0.3, 0);
  kit.box('render', G, 17.5, 0.45, 11.5, 0, 4.2, 0);
  kit.box('render', G, 16, 3.6, 0.4, 0, 2.2, -4.8);
  kit.box('glassClear', G, 15.6, 3.5, 0.08, 0, 2.2, 4.8);
  kit.box('glassClear', G, 0.08, 3.5, 9.4, 7.9, 2.2, 0);
  kit.box('glassClear', G, 0.08, 3.5, 9.4, -7.9, 2.2, 0);
  for (let i = 0; i < 4; i++) kit.box('dark', G, 0.8, 1.4, 2, -5 + i * 2.4, 1.2, -2.5); // treadmills
  kit.box('dark', G, 3, 1.8, 0.4, 4.5, 1.4, -3.9); // rack
  kit.box('terra', G, 4, 0.05, 2.5, 3, 0.53, 1.5); // mat
  // ---------------- Car park with solar canopies ----------------
  const parkC = new THREE.Vector3(10, Y, -48);
  kit.box('asphalt', I, 74, 0.14, 22, parkC.x, Y + 0.12, parkC.z);
  for (let i = 0; i < 3; i++) {
    const cx = parkC.x - 24 + i * 24;
    for (const px of [-9, 9]) kit.box('dark', I, 0.3, 3.4, 0.3, cx + px, Y + 1.8, parkC.z);
    kit.box('solar', I, 22, 0.16, 9, cx, Y + 3.7, parkC.z - 2, 0, -0.12);
    kit.box('solar', I, 22, 0.16, 9, cx, Y + 3.7, parkC.z + 6.5, 0, 0.12);
  }
  // ramp to the basement car park
  kit.box('dark', I, 7, 0.2, 16, -36, Y + 0.05, -46);
  kit.box('render', I, 0.4, 1.2, 16, -39.7, Y + 0.6, -46);
  kit.box('render', I, 0.4, 1.2, 16, -32.3, Y + 0.6, -46);
  // EV chargers
  for (let i = 0; i < 6; i++) kit.box('white', I, 0.4, 1.4, 0.3, parkC.x - 30 + i * 12, Y + 0.8, parkC.z - 9.4);

  // ---------------- Beach: loungers, parasols, a lifeguard post -------------
  for (let i = 0; i < 14; i++) {
    const x = -110 + i * 16 + (i % 3) * 2;
    const z = coastZ(x) - 26 - (i % 2) * 6;
    const y = heightAt(x, z);
    kit.box('dark', I, 0.06, 2.4, 0.06, x, y + 1.2, z);
    kit.shape('canvas', I, parasol, x, y + 2.5, z, 0.9, 0.9, 0.9);
    kit.box('white', I, 0.7, 0.25, 1.9, x - 1, y + 0.3, z + 1.2);
    kit.box('white', I, 0.7, 0.25, 1.9, x + 1, y + 0.3, z + 1.2);
  }
  // beach gate & steps
  kit.box('render', I, 8, 2.2, 0.6, 0, Y + 1.1, 64);
  kit.box('path', I, 3.6, 0.3, 30, 0, Y - 2.6, 80, 0, 0.18);

  const merged = kit.build(mats as unknown as Record<string, THREE.Material>, {
    cast: ['render', 'white', 'canvas', 'wood', 'solar', 'dark'],
    receive: ['path', 'lawn', 'deck', 'stone', 'asphalt', 'render', 'white'],
  });
  group.add(merged);

  // ---------------- Instanced vegetation & cars ----------------
  const vegMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const palmSpots: [number, number][] = [];
  for (let i = 0; i < 11; i++) palmSpots.push([-80 + i * 16, 60]);
  for (const x of [-28, -22, 22, 28]) palmSpots.push([x, 24]);
  for (const x of [-34, 34]) palmSpots.push([x, 6]);
  for (let i = 0; i < 10; i++) palmSpots.push([-160 + i * 34 + (i % 2) * 6, coastZ(-160 + i * 34) - 50]);
  for (const [x, z] of [[-86, 30], [86, 26], [-84, -10], [84, -20], [-20, -30], [26, -30]] as const) palmSpots.push([x, z]);
  const palmSlots: THREE.Matrix4[] = [];
  const palms = new THREE.InstancedMesh(palmGeometry(), vegMat, palmSpots.length);
  palmSpots.forEach(([x, z], i) => {
    const s = 0.85 + ((i * 37) % 10) / 25;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, Math.max(heightAt(x, z), x > -90 && x < 90 && z > -66 && z < 66 ? Y : -99), z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 2.4), new THREE.Vector3(s, s, s));
    palms.setMatrixAt(i, m);
    palmSlots.push(m);
  });
  palms.castShadow = true;
  palms.name = 'palms';
  group.add(palms);

  const oliveSpots: [number, number][] = [];
  for (let i = 0; i < (lowEnd ? 14 : 26); i++) {
    const side = i % 2 ? 1 : -1;
    const ox = side * (30 + ((i * 53) % 52)), oz = 28 + ((i * 29) % 30);
    if (ox > 24 && ox < 50 && oz > 26 && oz < 46) continue; // keep the gym pavilion clear
    oliveSpots.push([ox, oz]);
  }
  for (let i = 0; i < 8; i++) oliveSpots.push([-70 + ((i * 41) % 40), -36 - ((i * 13) % 12)]);
  const olives = new THREE.InstancedMesh(oliveGeometry(), vegMat, oliveSpots.length);
  oliveSpots.forEach(([x, z], i) => {
    const s = 0.8 + ((i * 17) % 10) / 22;
    olives.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, Y + 0.15, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i), new THREE.Vector3(s, s, s)));
  });
  olives.castShadow = true;
  group.add(olives);

  // shrubs: lavender, rosemary, bougainvillea
  const shrubGeo = new THREE.IcosahedronGeometry(0.7, 0);
  const shrubMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  const shrubCount = lowEnd ? 160 : 320;
  const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubCount);
  const palette = ['#8f7bb8', '#9a86c2', '#6f8045', '#7f8f50', '#c9558d', '#7a8a4c'].map((c) => new THREE.Color(c));
  for (let i = 0; i < shrubCount; i++) {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const h2 = Math.sin(i * 78.233) * 12543.123;
    const r1 = h1 - Math.floor(h1), r2 = h2 - Math.floor(h2);
    let x: number, z: number;
    if (i % 3 === 0) { x = -84 + r1 * 168; z = 60 + (r2 - 0.5) * 4; } // hedge along the promenade
    else if (i % 3 === 1) { x = (r1 < 0.5 ? -1 : 1) * (24 + r1 * 120 % 56); z = 26 + r2 * 32; }
    else { x = -84 + r1 * 168; z = -62 + r2 * 4; }
    const s = 0.6 + r2 * 0.7;
    if (x > 24 && x < 50 && z > 26 && z < 46) { shrubs.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); continue; }
    shrubs.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, Y + 0.4 * s, z), new THREE.Quaternion(), new THREE.Vector3(s, s * 0.8, s)));
    shrubs.setColorAt(i, palette[Math.floor(r1 * 97) % palette.length]);
  }
  shrubs.castShadow = !lowEnd;
  group.add(shrubs);

  // cars under the canopies
  const carGeo = mergeGeometries([
    colorize(new THREE.BoxGeometry(1.8, 0.7, 4.2).translate(0, 0.55, 0), '#ffffff'),
    colorize(new THREE.BoxGeometry(1.6, 0.55, 2.2).translate(0, 1.15, -0.2), '#c8d0d4'),
  ])!;
  const carMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3 });
  const cars = new THREE.InstancedMesh(carGeo, carMat, 16);
  const carCols = ['#e9e6df', '#2b2f33', '#8c99a3', '#5b6e7a', '#b8a58c', '#ffffff', '#3b4a5a', '#a33f2f'];
  let ci = 0;
  for (let row = 0; row < 2; row++)
    for (let k = 0; k < 8; k++) {
      if ((k + row) % 3 === 2) continue;
      cars.setMatrixAt(ci, new THREE.Matrix4().makeTranslation(parkC.x - 32 + k * 9, Y + 0.12, parkC.z + (row ? 5.5 : -5)));
      cars.setColorAt(ci, new THREE.Color(carCols[(k + row * 3) % carCols.length]));
      ci++;
    }
  cars.count = ci;
  cars.castShadow = true;
  group.add(cars);

  return {
    group,
    poolCentre: poolC,
    gymCentre: gymC,
    parkingCentre: parkC,
    gardenCentre: new THREE.Vector3(-48, Y, 40),
    palmSlots,
  };
}
