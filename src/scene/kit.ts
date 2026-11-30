import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/* Collects transformed primitives per material key, then merges each key into one mesh
   so the whole scheme renders in a handful of draw calls. */
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const unitBox = new THREE.BoxGeometry(1, 1, 1);

export class Kit {
  private buckets = new Map<string, THREE.BufferGeometry[]>();

  add(key: string, geo: THREE.BufferGeometry, m: THREE.Matrix4) {
    const g = geo.clone().applyMatrix4(m);
    if (!g.index) throw new Error('Kit expects indexed geometry');
    let arr = this.buckets.get(key);
    if (!arr) this.buckets.set(key, (arr = []));
    arr.push(g);
  }

  /** Axis-aligned (in parent space) box, x/y/z is the CENTRE. */
  box(key: string, parent: THREE.Matrix4, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) {
    _e.set(rx, ry, rz);
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(w, h, d)).premultiply(parent);
    this.add(key, unitBox, _m);
  }

  shape(key: string, parent: THREE.Matrix4, geo: THREE.BufferGeometry, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0) {
    _e.set(rx, ry, rz);
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)).premultiply(parent);
    this.add(key, geo, _m);
  }

  build(materials: Record<string, THREE.Material>, opts: { cast?: string[]; receive?: string[] } = {}) {
    const group = new THREE.Group();
    for (const [key, list] of this.buckets) {
      const mat = materials[key];
      if (!mat) throw new Error('Kit: no material for ' + key);
      const geo = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = key;
      mesh.castShadow = opts.cast ? opts.cast.includes(key) : false;
      mesh.receiveShadow = opts.receive ? opts.receive.includes(key) : false;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

export const M = (pos: THREE.Vector3Like, rotY = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(pos.x, pos.y, pos.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(1, 1, 1));

export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Shared materials, stylised architectural-model palette. */
export function makeMaterials() {
  const std = (color: string, roughness = 0.85, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });
  return {
    render: std('#f4eee4', 0.9),
    stone: std('#e2d3bb', 0.9),
    deck: std('#d9c7a8', 0.85),
    terra: std('#c0673f', 0.85),
    wood: std('#a87b52', 0.8),
    dark: std('#3a3530', 0.6, { metalness: 0.3 }),
    roof: std('#d6cbbb', 0.95),
    solar: std('#22303d', 0.35, { metalness: 0.5 }),
    lawn: std('#8fa35a', 1),
    leaf: std('#6f8045', 0.9),
    path: std('#e8dcc6', 0.95),
    asphalt: std('#8c8780', 0.95),
    white: std('#fbf8f2', 0.7),
    canvas: std('#efe2cc', 0.9, { side: THREE.DoubleSide }),
    glassRail: new THREE.MeshStandardMaterial({ color: '#cfe6ea', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false }),
    glass: new THREE.MeshStandardMaterial({ color: '#6f8f9e', roughness: 0.12, metalness: 0.45, envMapIntensity: 1.1 }),
    glassClear: new THREE.MeshStandardMaterial({ color: '#bcd8de', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.35, depthWrite: false }),
  };
}
export type Mats = ReturnType<typeof makeMaterials>;
