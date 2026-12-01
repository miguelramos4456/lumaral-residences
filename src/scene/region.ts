import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, coastZ, PLATEAU } from './env';
import type { Mats } from './kit';
import { stonePineGeometry, scrubGeometry, lobe } from './foliage';
import { insideIsland, ISLAND } from './diorama';

/* The immediate setting around the development: the hillside amphitheatre with stone pines and a
   scatter of white villas, and a few yachts moored in the bay. No distant map. */

export interface Landmark {
  id: string;
  title: string;
  time: string;
  pos: THREE.Vector3;
  home?: boolean;
}

export interface RegionResult {
  group: THREE.Group;
  landmarks: Landmark[];
  boats: THREE.InstancedMesh;
  boatSlots: THREE.Matrix4[];
}

const rand = (i: number) => {
  const s = Math.sin(i * 91.345 + 47.853) * 43758.5453;
  return s - Math.floor(s);
};

export function buildRegion(mats: Mats, lowEnd: boolean): RegionResult {
  const group = new THREE.Group();
  group.name = 'region';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const inSite = (x: number, z: number) => Math.abs(x) < 120 && z > -150 && z < 75; // keep the car-park approach clear

  /* ---------- Stone pines + dense maquis scrub over the hillside ---------- */
  const pineGeo = stonePineGeometry();
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  const treeCount = lowEnd ? 260 : 520;
  const trees = new THREE.InstancedMesh(pineGeo, treeMat, treeCount);
  let ti = 0;
  // clustered placement: pick cluster centres, then scatter around them
  for (let k = 0; ti < treeCount && k < treeCount * 8; k++) {
    const cluster = Math.floor(k / 9);
    const cx = ISLAND.cx + (rand(cluster * 7 + 1) * 2 - 1) * ISLAND.A;
    const cz = ISLAND.cz + (rand(cluster * 7 + 2) * 2 - 1) * ISLAND.B;
    const x = cx + (rand(k * 3 + 1) - 0.5) * 70;
    const z = cz + (rand(k * 3 + 2) - 0.5) * 70;
    const d = coastZ(x) - z;
    if (d < 60 || inSite(x, z) || z > 50 || !insideIsland(x, z, 5)) continue; // keep the sea view in front of the homes open
    const y = heightAt(x, z);
    const sc = 0.75 + rand(k * 7) * 0.7;
    m.compose(new THREE.Vector3(x, y - 0.4, z), q.setFromAxisAngle(up, rand(k * 5) * 6.28), new THREE.Vector3(sc, sc * (0.85 + rand(k * 11) * 0.35), sc));
    trees.setMatrixAt(ti++, m);
  }
  trees.count = ti;
  group.add(trees);

  // maquis: dense low evergreen scrub (lentisk, rosemary, broom) that gives the hills their texture
  const scrubCount = lowEnd ? 1400 : 3200;
  const scrubGeo = scrubGeometry();
  const scrubMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const scrub = new THREE.InstancedMesh(scrubGeo, scrubMat, scrubCount);
  // instance tint multiplies the foliage gradient: subtle species / sun variation
  const sc1 = new THREE.Color('#d8dcc8'), sc2 = new THREE.Color('#ffffff'), sc3 = new THREE.Color('#f2e6c4');
  const col = new THREE.Color();
  let si = 0;
  for (let k = 0; si < scrubCount && k < scrubCount * 4; k++) {
    // concentrated where the camera actually looks: within ~1 km of the residences
    const x = ISLAND.cx + (rand(k * 5 + 11) * 2 - 1) * ISLAND.A;
    const z = ISLAND.cz + (rand(k * 5 + 12) * 2 - 1) * ISLAND.B;
    const d = coastZ(x) - z;
    const ds = Math.hypot(x, z + 5);
    if (d < 52 || inSite(x, z) || ds < 110 || z > 55 || !insideIsland(x, z, 3)) continue;
    const y = heightAt(x, z);
    // smaller and lower close to the residences, fuller further up the slopes
    const near = THREE.MathUtils.smoothstep(ds, 150, 600);
    const s1 = (1.0 + rand(k * 5 + 13) * 2.4) * (0.55 + 0.45 * near);
    m.compose(new THREE.Vector3(x, y + s1 * 0.2, z), q.setFromAxisAngle(up, rand(k) * 6.28), new THREE.Vector3(s1 * 1.3, s1 * 0.6, s1 * 1.2));
    scrub.setMatrixAt(si, m);
    const r = rand(k * 5 + 14);
    scrub.setColorAt(si, col.copy(sc1).lerp(r < 0.5 ? sc2 : sc3, rand(k * 5 + 15)));
    si++;
  }
  scrub.count = si;
  group.add(scrub);

  /* ---------- Rock outcrops on steep ground, ridges and the headland cliffs ---------- */
  const rockGeo = lobe(1, 1.25, 0.72, 1.1, 0, 0.25, 0, '#4f4840', '#a1937f', 131, 2, 0.42);
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  const rockCount = lowEnd ? 70 : 150;
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  let ri = 0;
  const slopeAt = (x: number, z: number) => {
    const e = 6;
    const dx = heightAt(x + e, z) - heightAt(x - e, z);
    const dz = heightAt(x, z + e) - heightAt(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  };
  for (let k = 0; ri < rockCount && k < rockCount * 12; k++) {
    const x = ISLAND.cx + (rand(k * 7 + 301) * 2 - 1) * ISLAND.A;
    const z = ISLAND.cz + (rand(k * 7 + 302) * 2 - 1) * ISLAND.B;
    const d = coastZ(x) - z;
    if (d < 70 || inSite(x, z) || Math.hypot(x, z) < 120 || !insideIsland(x, z, 4)) continue;
    const sl = slopeAt(x, z);
    const y = heightAt(x, z);
    if (sl < 0.3 && y < 24 && rand(k + 5) > 0.1) continue; // mostly where the ground is steep or high
    const s1 = 2 + rand(k * 7 + 303) * (sl > 0.6 ? 9 : 5);
    m.compose(new THREE.Vector3(x, y - s1 * 0.25, z), q.setFromEuler(new THREE.Euler(rand(k) * 0.5, rand(k + 1) * 6.28, rand(k + 2) * 0.5)), new THREE.Vector3(s1 * (0.8 + rand(k + 3) * 0.6), s1 * (0.5 + rand(k + 4) * 0.5), s1));
    rocks.setMatrixAt(ri++, m);
  }
  rocks.count = ri;
  rocks.name = 'rocks';
  rocks.receiveShadow = true;
  group.add(rocks);

  /* ---------- A few yachts moored in the bay ---------- */
  const hull = new THREE.BoxGeometry(4, 1.6, 14);
  const cabin = new THREE.BoxGeometry(3, 1.4, 5).translate(0, 1.4, -1);
  const mast = new THREE.CylinderGeometry(0.12, 0.12, 14, 4).translate(0, 7, 1);
  const boatGeo = mergeGeometries([hull, cabin, mast])!;
  const spots: [number, number, number][] = [[-95, 190, 0.4], [80, 196, -0.6]];
  const boats = new THREE.InstancedMesh(boatGeo, mats.white, spots.length);
  const boatSlots: THREE.Matrix4[] = [];
  spots.forEach(([x, z, r], i) => {
    m.compose(new THREE.Vector3(x, 0.4, z), q.setFromAxisAngle(up, r), new THREE.Vector3(1, 1, 1));
    boatSlots.push(m.clone());
    boats.setMatrixAt(i, m);
  });
  boats.name = 'boats';
  group.add(boats);

  /* ---------- Local labels for the setting chapter ---------- */
  const at = (x: number, z: number, lift = 0) => new THREE.Vector3(x, heightAt(x, z) + lift, z);
  const landmarks: Landmark[] = [
    { id: 'home', title: 'Lumaral', time: 'The residences', pos: new THREE.Vector3(0, PLATEAU + 34, -6), home: true },
    { id: 'beach', title: 'The beach', time: '3 min walk', pos: at(-70, coastZ(-70) - 20, 4) },
    { id: 'promenade', title: 'Seafront promenade', time: 'At the garden gate', pos: at(120, coastZ(120) - 52, 6) },
    { id: 'hills', title: 'Hillside trails', time: '10 min walk', pos: at(-120, -150, 14) },
  ];

  return { group, landmarks, boats, boatSlots };
}
