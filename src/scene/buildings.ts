import * as THREE from 'three';
import { BUILDINGS, UNITS, UNIT_W, BUILDING_D, FLOOR_H, PLINTH, TERRACE_D, type Unit } from '../data/units';
import { PLATEAU } from './env';
import { Kit, M, type Mats } from './kit';

export interface UnitSlot {
  unit: Unit;
  /** world-space centre of the unit's front facade (glazing line) */
  facade: THREE.Vector3;
  /** world-space outward normal of the facade (towards the sea) */
  normal: THREE.Vector3;
  /** world matrix of the unit's floor centre (local: +z = out to terrace) */
  floor: THREE.Matrix4;
}

export interface BuildingsResult {
  group: THREE.Group;
  slots: UnitSlot[];
  overlay: THREE.InstancedMesh;
  glazing: THREE.InstancedMesh;
}

export const STATUS_COLOR = {
  available: new THREE.Color('#4f9e78'),
  reserved: new THREE.Color('#d4a24c'),
  sold: new THREE.Color('#a95a50'),
  muted: new THREE.Color('#d9d2c6'),
};

export function buildBuildings(mats: Mats): BuildingsResult {
  const kit = new Kit();
  const group = new THREE.Group();
  group.name = 'buildings';
  const slots: UnitSlot[] = [];

  const glazingGeo = new THREE.BoxGeometry(1, 1, 1);
  const glazing = new THREE.InstancedMesh(glazingGeo, mats.glass, UNITS.length);
  glazing.name = 'glazing';
  const overlayMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.0, depthWrite: false });
  const overlay = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), overlayMat, UNITS.length);
  overlay.name = 'unit-overlay';
  overlay.visible = false;
  overlay.renderOrder = 5;

  const tmp = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();

  for (const b of BUILDINGS) {
    const W = b.cols * UNIT_W;
    const D = BUILDING_D;
    const F = b.floors;
    const H = PLINTH + F * FLOOR_H;
    const T = TERRACE_D;
    const P = M({ x: b.x, y: PLATEAU, z: b.z }, b.rotY);

    // plinth & ground terrace
    kit.box('stone', P, W + 3, PLINTH, D + T + 3, 0, PLINTH / 2, T / 2);
    // body: back, sides (front is open: glazing + slabs make the facade)
    kit.box('render', P, W, H - PLINTH, 0.35, 0, PLINTH + (H - PLINTH) / 2, -D / 2 + 0.175);
    kit.box('render', P, 0.45, H - PLINTH + 0.4, D + T + 0.2, -W / 2 - 0.2, PLINTH + (H - PLINTH + 0.4) / 2, T / 2);
    kit.box('render', P, 0.45, H - PLINTH + 0.4, D + T + 0.2, W / 2 + 0.2, PLINTH + (H - PLINTH + 0.4) / 2, T / 2);
    // roof slab extends over the top terraces
    kit.box('render', P, W + 1.2, 0.5, D + T + 0.8, 0, H + 0.25, T / 2);
    kit.box('roof', P, W - 1, 0.06, D - 1, 0, H + 0.53, -0.5);
    // parapet
    kit.box('render', P, W + 1.2, 0.7, 0.25, 0, H + 0.85, -D / 2 - 0.27);
    // floor slabs (terraces), interior floors and spandrel bands
    for (let f = 0; f < F; f++) {
      const y = PLINTH + f * FLOOR_H;
      if (f > 0) {
        kit.box('render', P, W + 0.4, 0.38, D + T, 0, y - 0.19, T / 2);
      }
      // glass balustrade + slim top rail
      kit.box('glassRail', P, W - 0.2, 1.05, 0.05, 0, y + 0.53, D / 2 + T - 0.08);
      kit.box('dark', P, W - 0.2, 0.05, 0.08, 0, y + 1.07, D / 2 + T - 0.08);
      // privacy fins between units (terracotta accent)
      for (let c = 1; c < b.cols; c++) {
        const x = -W / 2 + c * UNIT_W;
        kit.box('terra', P, 0.3, FLOOR_H, T + 0.5, x, y + FLOOR_H / 2, D / 2 + T / 2 - 0.25);
      }
      // a planter at each end of every terrace
      for (const sx of [-1, 1]) {
        kit.box('stone', P, 1.4, 0.55, 0.6, sx * (W / 2 - 1.1), y + 0.28, D / 2 + T - 0.55);
        kit.box('leaf', P, 1.2, 0.5, 0.45, sx * (W / 2 - 1.1), y + 0.7, D / 2 + T - 0.55);
      }
      // back windows
      for (let c = 0; c < b.cols; c++) {
        const x = -W / 2 + (c + 0.5) * UNIT_W;
        kit.box('dark', P, 4.2, 1.5, 0.08, x - 2.2, y + 1.6, -D / 2 - 0.02);
        kit.box('dark', P, 1.4, 2.3, 0.08, x + 2.6, y + 1.2, -D / 2 - 0.02);
      }
    }
    // lift/stair core + rooftop pergola + solar
    kit.box('terra', P, 5, 3.2, 5, -W / 2 + UNIT_W, H + 1.6, -D / 2 + 3);
    for (let i = 0; i < 9; i++) kit.box('wood', P, 0.18, 0.22, 7, W / 2 - 3 - i * 1.1, H + 2.9, 1);
    kit.box('wood', P, 10, 0.25, 0.25, W / 2 - 7.4, H + 2.7, -2.4);
    kit.box('wood', P, 10, 0.25, 0.25, W / 2 - 7.4, H + 2.7, 4.4);
    for (const px of [W / 2 - 2.6, W / 2 - 12.2]) for (const pz of [-2.4, 4.4]) kit.box('wood', P, 0.25, 2.6, 0.25, px, H + 1.4, pz);
    for (let i = 0; i < 4; i++) kit.box('solar', P, 3.6, 0.1, 2.2, -W / 2 + UNIT_W + 6 + i * 4, H + 1, -3, 0, -0.35);

    // units
    for (let f = 0; f < F; f++) {
      for (let c = 0; c < b.cols; c++) {
        const unit = UNITS.find((u) => u.building === b.id && u.floor === f && u.col === c)!;
        const x = -W / 2 + (c + 0.5) * UNIT_W;
        const y = PLINTH + f * FLOOR_H;
        // glazing (recessed facade)
        tmp.compose(p.set(x, y + (FLOOR_H - 0.38) / 2, D / 2 - 0.25), q.identity(), s.set(UNIT_W - 0.6, FLOOR_H - 0.38, 0.12)).premultiply(P);
        glazing.setMatrixAt(unit.index, unit.isShow ? new THREE.Matrix4().makeScale(0, 0, 0) : tmp);
        // overlay volume around the terrace
        tmp.compose(p.set(x, y + FLOOR_H / 2 - 0.05, D / 2 + T / 2 - 0.05), q.identity(), s.set(UNIT_W - 0.55, FLOOR_H - 0.25, T + 0.75)).premultiply(P);
        overlay.setMatrixAt(unit.index, tmp);
        const floor = new THREE.Matrix4().compose(new THREE.Vector3(x, y, D / 2 - 0.25 - 6.5), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)).premultiply(P);
        const facade = new THREE.Vector3(x, y + FLOOR_H / 2, D / 2).applyMatrix4(P);
        const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rotY));
        slots[unit.index] = { unit, facade, normal, floor };
        overlay.setColorAt(unit.index, STATUS_COLOR[unit.status]);
      }
    }
  }
  glazing.instanceMatrix.needsUpdate = true;
  overlay.instanceMatrix.needsUpdate = true;
  if (overlay.instanceColor) overlay.instanceColor.needsUpdate = true;
  glazing.computeBoundingSphere();
  overlay.computeBoundingSphere();

  const merged = kit.build(mats as unknown as Record<string, THREE.Material>, {
    cast: ['render', 'terra', 'stone', 'wood'],
    receive: ['render', 'stone', 'roof', 'terra'],
  });
  merged.name = 'building-kit';
  group.add(merged, glazing, overlay);
  glazing.castShadow = false;
  glazing.receiveShadow = false;
  return { group, slots, overlay, glazing };
}
