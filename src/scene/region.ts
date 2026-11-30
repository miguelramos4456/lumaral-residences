import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, coastZ, AIRPORT, GOLF, PLATEAU } from './env';
import { Kit, type Mats } from './kit';

export interface Landmark {
  id: string;
  title: string;
  time: string;
  pos: THREE.Vector3;
  home?: boolean;
}

export interface RegionResult {
  group: THREE.Group;
  routes: THREE.Mesh;
  routeUniforms: { uTime: { value: number }; uDraw: { value: number }; uOpacity: { value: number } };
  landmarks: Landmark[];
}

const rand = (i: number) => {
  const s = Math.sin(i * 91.345 + 47.853) * 43758.5453;
  return s - Math.floor(s);
};

export function buildRegion(mats: Mats, lowEnd: boolean): RegionResult {
  const group = new THREE.Group();
  group.name = 'region';
  const kit = new Kit();
  const I = new THREE.Matrix4();

  /* ---------- Old town: white houses with terracotta roofs on the hillside ---------- */
  const townX = 1150;
  const houses = lowEnd ? 260 : 460;
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  const roofGeo = new THREE.ConeGeometry(0.75, 0.5, 4, 1).rotateY(Math.PI / 4);
  const walls = new THREE.InstancedMesh(wallGeo, mats.white, houses);
  const roofs = new THREE.InstancedMesh(roofGeo, mats.terra, houses);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < houses; i++) {
    const r = Math.sqrt(rand(i)) * 330;
    const a = rand(i + 999) * Math.PI * 2;
    const x = townX + Math.cos(a) * r * 1.3;
    let z = coastZ(x) - 40 - Math.abs(Math.sin(a)) * r * 0.9;
    z = Math.min(z, coastZ(x) - 30);
    const y = heightAt(x, z);
    const w = 7 + rand(i + 5) * 9, d = 7 + rand(i + 7) * 8, h = 5 + rand(i + 9) * 7;
    q.setFromAxisAngle(up, (rand(i + 3) - 0.5) * 0.5);
    m.compose(new THREE.Vector3(x, y + h / 2 - 1, z), q, new THREE.Vector3(w, h, d));
    walls.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(x, y + h - 1 + 1.2, z), q, new THREE.Vector3(w * 1.05, 2.4, d * 1.05));
    roofs.setMatrixAt(i, m);
  }
  // church
  const cy = heightAt(townX, coastZ(townX) - 140);
  kit.box('white', I, 12, 40, 12, townX, cy + 20, coastZ(townX) - 140);
  kit.box('terra', I, 13, 3, 13, townX, cy + 41, coastZ(townX) - 140);
  kit.box('white', I, 34, 16, 18, townX + 20, cy + 8, coastZ(townX) - 140);
  group.add(walls, roofs);

  /* ---------- Marina ---------- */
  const mx = -1050;
  const mz = coastZ(mx);
  // breakwater
  const arm = (x0: number, z0: number, x1: number, z1: number, w: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    kit.box('stone', I, w, 5, len, (x0 + x1) / 2, 1.2, (z0 + z1) / 2, Math.atan2(x1 - x0, z1 - z0));
  };
  arm(mx - 260, mz - 5, mx - 230, mz + 240, 20);
  arm(mx - 230, mz + 240, mx + 120, mz + 300, 20);
  arm(mx + 200, mz - 5, mx + 210, mz + 150, 16);
  // pontoons
  for (let i = 0; i < 6; i++) kit.box('path', I, 6, 1, 170, mx - 180 + i * 60, 0.5, mz + 100);
  // marina buildings
  for (let i = 0; i < 8; i++) kit.box('white', I, 30, 10, 18, mx - 220 + i * 50, heightAt(mx - 220 + i * 50, mz - 30) + 4, mz - 30);
  // boats
  const hull = new THREE.BoxGeometry(4, 1.6, 14);
  const cabin = new THREE.BoxGeometry(3, 1.4, 5).translate(0, 1.4, -1);
  const mast = new THREE.CylinderGeometry(0.12, 0.12, 14, 4).translate(0, 7, 1);
  const boatGeo = mergeGeometries([hull, cabin, mast])!;
  const boats = new THREE.InstancedMesh(boatGeo, mats.white, lowEnd ? 60 : 110);
  let bi = 0;
  for (let p = 0; p < 6 && bi < boats.count; p++)
    for (let k = 0; k < 20 && bi < boats.count; k++) {
      const side = k % 2 ? 1 : -1;
      m.compose(new THREE.Vector3(mx - 180 + p * 60 + side * 11, 0.5, mz + 30 + Math.floor(k / 2) * 15), q.identity(), new THREE.Vector3(1, 1, rand(bi) * 0.5 + 0.8));
      m.multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
      boats.setMatrixAt(bi++, m);
    }
  group.add(boats);

  /* ---------- Golf: clubhouse (fairways are painted into the terrain) ---------- */
  const gy = heightAt(GOLF.x, GOLF.z + 300);
  kit.box('white', I, 60, 9, 24, GOLF.x - 40, gy + 4, GOLF.z + 300);
  kit.box('terra', I, 64, 1.2, 28, GOLF.x - 40, gy + 9, GOLF.z + 300);

  /* ---------- Airport ---------- */
  const ay = AIRPORT.y;
  const ax = (AIRPORT.x0 + AIRPORT.x1) / 2;
  const az = (AIRPORT.z0 + AIRPORT.z1) / 2;
  kit.box('asphalt', I, 1900, 0.6, 60, ax, ay + 0.3, az + 60);
  kit.box('asphalt', I, 1500, 0.5, 24, ax, ay + 0.3, az - 30);
  kit.box('white', I, 380, 22, 70, ax, ay + 11, az - 150);
  kit.box('glass', I, 360, 8, 1, ax, ay + 12, az - 114);
  kit.box('white', I, 12, 60, 12, ax + 280, ay + 30, az - 130);
  kit.box('glass', I, 18, 8, 18, ax + 280, ay + 62, az - 130);
  const planeGeo = mergeGeometries([new THREE.BoxGeometry(5, 5, 44), new THREE.BoxGeometry(40, 1, 7).translate(0, 0, 2), new THREE.BoxGeometry(14, 1, 4).translate(0, 2, -19)])!;
  const planes = new THREE.InstancedMesh(planeGeo, mats.white, 5);
  for (let i = 0; i < 5; i++) {
    m.compose(new THREE.Vector3(ax - 150 + i * 75, ay + 3, az - 85), q.setFromAxisAngle(up, 0), new THREE.Vector3(1, 1, 1));
    planes.setMatrixAt(i, m);
  }
  group.add(planes);

  /* ---------- Stone pines & scrub across the hills ---------- */
  const tint = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) arr.set([c.r, c.g, c.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  const pineGeo = mergeGeometries([
    tint(new THREE.CylinderGeometry(0.3, 0.45, 6, 5).translate(0, 3, 0), '#6d5a46'),
    tint(new THREE.IcosahedronGeometry(3.4, 0).scale(1.3, 0.5, 1.3).translate(0, 6.6, 0), '#5f7041'),
  ].map((g) => (g.index ? g.toNonIndexed() : g)))!;
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  const treeCount = lowEnd ? 900 : 1800;
  const trees = new THREE.InstancedMesh(pineGeo, treeMat, treeCount);
  let ti = 0;
  for (let k = 0; ti < treeCount && k < treeCount * 6; k++) {
    const x = -1900 + rand(k * 3 + 1) * 5200;
    const d = 60 + Math.pow(rand(k * 3 + 2), 1.6) * 2300;
    const z = coastZ(x) - d;
    if (Math.abs(x) < 110 && z > -90) continue; // the site
    if (Math.hypot(x - townX, (z - (coastZ(townX) - 150)) * 1.1) < 380) continue;
    if (Math.hypot(x - GOLF.x, (z - GOLF.z) * 1.3) < 380 && rand(k) > 0.15) continue;
    if (x > AIRPORT.x0 - 120 && x < AIRPORT.x1 + 120 && z > AIRPORT.z0 - 120 && z < AIRPORT.z1 + 120) continue;
    if (Math.abs(x - mx) < 300 && d < 120) continue;
    const sc = 0.7 + rand(k * 7) * 0.7;
    m.compose(new THREE.Vector3(x, heightAt(x, z) - 0.5, z), q.setFromAxisAngle(up, rand(k * 5) * 6.28), new THREE.Vector3(sc, sc * (0.8 + rand(k * 11) * 0.4), sc));
    trees.setMatrixAt(ti++, m);
  }
  trees.count = ti;
  group.add(trees);

  const merged = kit.build(mats as unknown as Record<string, THREE.Material>);
  group.add(merged);

  /* ---------- Landmarks & route lines ---------- */
  const at = (x: number, z: number, lift = 0) => new THREE.Vector3(x, heightAt(x, z) + lift, z);
  const home = new THREE.Vector3(0, PLATEAU + 18, 0);
  const landmarks: Landmark[] = [
    { id: 'home', title: 'Lumaral', time: 'The development', pos: home.clone().setY(PLATEAU + 60), home: true },
    { id: 'beach', title: 'Beach', time: '3 min walk', pos: at(-170, coastZ(-170) - 15, 4) },
    { id: 'town', title: 'Old town', time: '8 min drive', pos: at(townX, coastZ(townX) - 140, 50) },
    { id: 'marina', title: 'Marina', time: '10 min drive', pos: at(mx, mz - 30, 20) },
    { id: 'golf', title: 'Golf club', time: '6 min drive', pos: at(GOLF.x, GOLF.z, 20) },
    { id: 'airport', title: 'Airport', time: '35 min drive', pos: new THREE.Vector3(ax, ay + 40, az - 150) },
  ];

  const routeUniforms = { uTime: { value: 0 }, uDraw: { value: 0 }, uOpacity: { value: 0 } };
  const routeGeos: THREE.BufferGeometry[] = [];
  const routeTargets: [number, number][] = [
    [-170, coastZ(-170) - 20],
    [townX, coastZ(townX) - 140],
    [mx, mz - 30],
    [GOLF.x, GOLF.z],
    [ax, az - 110],
  ];
  for (const [tx, tz] of routeTargets) {
    const pts: THREE.Vector3[] = [];
    const sx = 0, sz = -20;
    const dist = Math.hypot(tx - sx, tz - sz);
    const n = Math.max(12, Math.floor(dist / 40));
    // bow inland a little so the routes read as roads, not straight lines
    const bow = Math.min(240, dist * 0.18);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      let x = sx + (tx - sx) * t;
      let z = sz + (tz - sz) * t - Math.sin(t * Math.PI) * bow;
      z = Math.min(z, coastZ(x) - 20);
      pts.push(new THREE.Vector3(x, heightAt(x, z) + 8, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const samples = Math.max(40, Math.floor(dist / 12));
    const width = 9;
    const verts: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const p = new THREE.Vector3();
    const tng = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      curve.getPointAt(t, p);
      curve.getTangentAt(t, tng);
      side.set(-tng.z, 0, tng.x).normalize().multiplyScalar(width / 2);
      p.y = Math.max(p.y, heightAt(p.x, p.z) + 8);
      verts.push(p.x - side.x, p.y, p.z - side.z, p.x + side.x, p.y, p.z + side.z);
      uvs.push(0, t * dist, 1, t * dist);
      if (i < samples) {
        const o = i * 2;
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    // normalized progress along route in a 2nd attribute
    const prog: number[] = [];
    for (let i = 0; i <= samples; i++) prog.push(i / samples, i / samples);
    g.setAttribute('prog', new THREE.Float32BufferAttribute(prog, 1));
    g.setIndex(idx);
    routeGeos.push(g);
  }
  const routeGeo = mergeGeometries(routeGeos)!;
  const routeMat = new THREE.ShaderMaterial({
    uniforms: routeUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float prog; varying vec2 vUv; varying float vProg;
      void main() { vUv = uv; vProg = prog; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uDraw; uniform float uOpacity; varying vec2 vUv; varying float vProg;
      void main() {
        if (vProg > uDraw) discard;
        float dash = step(0.45, fract(vUv.y / 38.0 - uTime * 0.6));
        float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
        vec3 col = mix(vec3(1.0, 0.96, 0.9), vec3(0.78, 0.36, 0.2), dash);
        gl_FragColor = vec4(col, uOpacity * (0.55 + 0.45 * edge));
      }`,
  });
  const routes = new THREE.Mesh(routeGeo, routeMat);
  routes.renderOrder = 10;
  routes.frustumCulled = false;
  routes.visible = false;
  group.add(routes);

  return { group, routes, routeUniforms, landmarks };
}
