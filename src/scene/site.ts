import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLATEAU, heightAt, coastZ, makePoolMaterial } from './env';
import { Kit, M, type Mats } from './kit';
import { colorize, ensureIndexed } from './foliage';
import { makePalm, makeOlive, makeCypress, makeShrub, type Plant } from './foliage2';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const Y = PLATEAU;

/** Where a replaceable prop sits: ground-contact centre, facing (rotY) and uniform scale. */
export type Slot = THREE.Matrix4;
const slot = (x: number, y: number, z: number, rotY = 0, s = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(s, s, s));

export interface SiteResult {
  group: THREE.Group;
  slots: Record<'loungers' | 'parasols' | 'olives' | 'cars' | 'cypress', Slot[]>;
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
  const loungerKit = new Kit();
  const parasolKit = new Kit();
  const loungerSlots: Slot[] = [];
  const parasolSlots: Slot[] = [];
  // procedural lounger: length along local z, backrest at -z (head end); GLB front (+z) = feet end
  const addLounger = (x: number, y: number, z: number, r: number) => {
    const P = slot(x, y, z, r);
    loungerKit.box('white', P, 0.7, 0.3, 1.9, 0, 0.35, 0);
    loungerKit.box('white', P, 0.7, 0.7, 0.12, 0, 0.6, -0.9, 0, -0.5);
    loungerSlots.push(P);
  };
  const parasol = new THREE.ConeGeometry(1.8, 0.7, 10, 1, true);
  const addParasol = (x: number, y: number, z: number, s = 1) => {
    const P = slot(x, y, z, 0, s);
    parasolKit.box('dark', P, 0.07, 2.6, 0.07, 0, 1.3, 0);
    parasolKit.shape('canvas', P, parasol, 0, 2.75, 0);
    parasolSlots.push(P);
  };
  for (const [x, z, r] of loungerSpots) addLounger(x, Y + 0.15, z, r);
  for (const [x, z] of [[-15.5, 28], [-10, 28], [9, 28], [14.5, 28], [-1, 12.5]] as const) addParasol(x, Y + 0.3, z);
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
  // natural clusters (a beach club in front of the gate, families scattered along the sand) rather than a grid;
  // every set faces the water, with a little jitter in spacing, depth and angle
  const jit = (k: number) => { const h = Math.sin(k * 91.7 + 13.1) * 43758.5453; return h - Math.floor(h) - 0.5; };
  const clusters: [number, number][] = [[-96, 3], [-52, 2], [-8, 5], [44, 3], [92, 2], [134, 1]];
  let k = 0;
  for (const [cx, n] of clusters) {
    for (let i = 0; i < n; i++, k++) {
      const x = cx + (i - (n - 1) / 2) * 5.2 + jit(k) * 1.6;
      const z = coastZ(x) - 24 - (i % 2) * 3.5 + jit(k + 40) * 2.5;
      const y = heightAt(x, z);
      const r = Math.PI + jit(k + 80) * 0.35;
      addParasol(x, y, z, 0.85 + jit(k + 120) * 0.15);
      addLounger(x - 1 + jit(k + 7) * 0.3, y, z + 1.2, r);
      if (jit(k + 160) > -0.3) addLounger(x + 1 + jit(k + 9) * 0.3, y, z + 1.3, r + jit(k + 11) * 0.2);
    }
  }
  // beach gate & steps
  kit.box('render', I, 8, 2.2, 0.6, 0, Y + 1.1, 64);
  kit.box('path', I, 3.6, 0.3, 30, 0, Y - 2.6, 80, 0, 0.18);

  const merged = kit.build(mats as unknown as Record<string, THREE.Material>, {
    cast: ['render', 'white', 'canvas', 'wood', 'solar', 'dark'],
    receive: ['path', 'lawn', 'deck', 'stone', 'asphalt', 'render', 'white'],
  });
  merged.name = 'site-kit';
  group.add(merged);
  const loungers = loungerKit.build(mats as unknown as Record<string, THREE.Material>, { cast: ['white'], receive: ['white'] });
  loungers.name = 'loungers';
  const parasols = parasolKit.build(mats as unknown as Record<string, THREE.Material>, { cast: ['canvas', 'dark'] });
  parasols.name = 'parasols';
  group.add(loungers, parasols);

  // ---------------- Instanced vegetation & cars ----------------
  // leaf-card vegetation with alpha-cut foliage textures (foliage2.ts); cut-outs also respected in shadows
  const plantMesh = (pl: Plant, n: number) => {
    const im = new THREE.InstancedMesh(pl.geometry, pl.material, n);
    im.customDepthMaterial = pl.material.userData.customDepthMaterial as THREE.Material;
    return im;
  };
  const palmSpots: [number, number][] = [];
  for (let i = 0; i < 11; i++) palmSpots.push([-80 + i * 16, 60]);
  for (const x of [-28, -22, 22, 28]) palmSpots.push([x, 24]);
  for (const x of [-34, 34]) palmSpots.push([x, 6]);
  for (let i = 0; i < 10; i++) palmSpots.push([-160 + i * 34 + (i % 2) * 6, coastZ(-160 + i * 34) - 50]);
  for (const [x, z] of [[-86, 30], [86, 26], [-84, -10], [84, -20], [-20, -30], [26, -30]] as const) palmSpots.push([x, z]);
  const palmSlots: THREE.Matrix4[] = [];
  const palms = plantMesh(makePalm(), palmSpots.length);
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
  const olives = plantMesh(makeOlive(), oliveSpots.length);
  const oliveSlots: Slot[] = [];
  oliveSpots.forEach(([x, z], i) => {
    const s = 0.8 + ((i * 17) % 10) / 22;
    const m = slot(x, Y + 0.15, z, i, s);
    olives.setMatrixAt(i, m);
    oliveSlots.push(m);
  });
  olives.castShadow = true;
  olives.name = 'olives';
  group.add(olives);

  // Italian cypress rows along the entrance drive and the north boundary
  const cypPlant = makeCypress();
  const cypSpots: [number, number][] = [];
  for (let i = 0; i < 12; i++) cypSpots.push([-84 + i * 5.5, -60]);
  for (let i = 0; i < 9; i++) cypSpots.push([48 + i * 4.5, -60]);
  for (let i = 0; i < 6; i++) cypSpots.push([-42, -30 - i * 5]);
  const cypress = plantMesh(cypPlant, cypSpots.length);
  const cypSlots: Slot[] = [];
  cypSpots.forEach(([x, z], i) => {
    const m = slot(x, Y + 0.1, z, i * 1.3, 0.85 + ((i * 7) % 5) / 14);
    cypress.setMatrixAt(i, m);
    cypSlots.push(m);
  });
  cypress.castShadow = true;
  cypress.name = 'cypress';
  group.add(cypress);

  // shrubs: clipped evergreens, lavender and rosemary drifts, bougainvillea against the walls
  const kinds = ['green', 'lavender', 'rosemary', 'bougain'] as const;
  const shrubCount = lowEnd ? 160 : 340;
  const spots: Record<(typeof kinds)[number], THREE.Matrix4[]> = { green: [], lavender: [], rosemary: [], bougain: [] };
  for (let i = 0; i < shrubCount; i++) {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const h2 = Math.sin(i * 78.233) * 12543.123;
    const r1 = h1 - Math.floor(h1), r2 = h2 - Math.floor(h2);
    let x: number, z: number, kind: (typeof kinds)[number];
    if (i % 4 === 0) { x = -84 + r1 * 168; z = 61.2; kind = r2 < 0.35 ? 'bougain' : 'green'; } // hedge + climbers on the sea wall
    else if (i % 4 === 1) { x = (r1 < 0.5 ? -1 : 1) * (24 + ((r1 * 120) % 56)); z = 25 + r2 * 16; kind = r2 < 0.5 ? 'lavender' : 'rosemary'; }
    else if (i % 4 === 2) { x = (r2 < 0.5 ? -1 : 1) * (42 + r1 * 40); z = 49 + r2 * 9; kind = r1 < 0.5 ? 'lavender' : 'green'; }
    else { x = -84 + r1 * 168; z = -61.5; kind = r2 < 0.25 ? 'bougain' : 'green'; }
    if (x > 24 && x < 50 && z > 26 && z < 46) continue; // gym pavilion
    if (Math.abs(x) < 3 && z > 20) continue; // keep the central path clear
    const s = 0.7 + r2 * 0.7;
    spots[kind].push(new THREE.Matrix4().compose(new THREE.Vector3(x, Y + 0.12, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r1 * 6.28), new THREE.Vector3(s, s * (0.85 + r1 * 0.3), s)));
  }
  for (const kind of kinds) {
    if (!spots[kind].length) continue;
    const im = plantMesh(makeShrub(kind), spots[kind].length);
    spots[kind].forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = !lowEnd;
    im.receiveShadow = true;
    im.name = 'shrubs-' + kind;
    group.add(im);
  }

  // cars under the canopies
  // modern EV saloon: rounded body (paint colour comes from the instance colour), dark tinted glasshouse,
  // wheels with silver rims, light bars front and rear
  const wheel = (x: number, z: number) => [
    colorize(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 16).rotateZ(Math.PI / 2).translate(x, 0.36, z), '#141414'),
    colorize(new THREE.CylinderGeometry(0.22, 0.22, 0.28, 12).rotateZ(Math.PI / 2).translate(x, 0.36, z), '#9aa0a6'),
  ];
  const carGeo = mergeGeometries([
    colorize(new RoundedBoxGeometry(1.86, 0.62, 4.5, 3, 0.18).translate(0, 0.62, 0), '#ffffff'),
    colorize(new RoundedBoxGeometry(1.62, 0.52, 2.5, 3, 0.2).translate(0, 1.12, -0.15), '#1b2228'),
    colorize(new THREE.BoxGeometry(1.5, 0.06, 0.05).translate(0, 0.78, 2.26), '#f4f1e6'),
    colorize(new THREE.BoxGeometry(1.6, 0.07, 0.05).translate(0, 0.86, -2.26), '#8a1d1d'),
    ...wheel(-0.86, 1.4), ...wheel(0.86, 1.4), ...wheel(-0.86, -1.42), ...wheel(0.86, -1.42),
  ].map(ensureIndexed))!;
  const carMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.45, envMapIntensity: 1.3 });
  const cars = new THREE.InstancedMesh(carGeo, carMat, 32);
  const carCols = ['#e9e6df', '#2b2f33', '#8c99a3', '#5b6e7a', '#b8a58c', '#ffffff', '#3b4a5a', '#a33f2f'];
  let ci = 0;
  const carSlots: Slot[] = [];
  // park cars in the real 2.6 m bays (north row faces the aisle, south row too), ~60 % occupancy
  for (const [rowZ, rot] of [[-53.5, 0], [-42.5, Math.PI]] as const) {
    for (let i = 0; i < 26 && ci < 32; i++) {
      const hsh = Math.abs(Math.sin(i * 12.9898 + rowZ) * 43758.5453) % 1;
      if (hsh > 0.62 || i === 13) continue;
      const cm = slot(-25 + (i + 0.5) * 2.6, Y + 0.12, rowZ, rot);
      cars.setMatrixAt(ci, cm);
      carSlots.push(cm);
      cars.setColorAt(ci, new THREE.Color(carCols[(i * 7 + (rot ? 3 : 0)) % carCols.length]));
      ci++;
    }
  }
  cars.count = ci;
  cars.castShadow = true;
  cars.name = 'cars';
  group.add(cars);

  return {
    group,
    poolCentre: poolC,
    gymCentre: gymC,
    parkingCentre: parkC,
    gardenCentre: new THREE.Vector3(-48, Y, 40),
    palmSlots,
    slots: { loungers: loungerSlots, parasols: parasolSlots, olives: oliveSlots, cars: carSlots, cypress: cypSlots },
  };
}
