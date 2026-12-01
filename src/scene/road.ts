import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, PLATEAU } from './env';

/* Access road: leaves the car park through the north gate and climbs the hillside in two bends.
   Asphalt ribbon with kerbs and a dashed centre line, street lamps that glow at dusk, and a few cars
   driving in both directions so the place feels lived-in. */

export interface Road {
  group: THREE.Group;
  /** call every frame */
  update(dt: number): void;
  /** 0 = day .. 1 = dusk (lamp glow) */
  setEvening(v: number): void;
}

const inSite = (x: number, z: number) => Math.abs(x) < 88 && z > -64;

export function buildRoad(asphalt: THREE.Material, carGeo: THREE.BufferGeometry | null, carMat: THREE.Material | null, lowEnd: boolean): Road {
  const group = new THREE.Group();
  group.name = 'road';
  const ctrl = [
    [-30, -56], [-30, -66], [-32, -88], [-46, -118], [-84, -146], [-140, -166], [-196, -196], [-236, -244], [-258, -306], [-266, -380], [-262, -470],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
  const len = curve.getLength();
  const step = 2.5;
  const n = Math.ceil(len / step);
  const W = 7;
  const yAt = (x: number, z: number) => (inSite(x, z) ? PLATEAU + 0.16 : heightAt(x, z) + 0.28);

  const ribbon = (half0: number, half1: number, lift: number, keep?: (i: number) => boolean) => {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    let vi = 0;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      curve.getPointAt(u, p);
      curve.getTangentAt(u, t);
      const rx = -t.z, rz = t.x; // right-hand side
      const rl = Math.hypot(rx, rz) || 1;
      const ax = p.x + (rx / rl) * half0, az = p.z + (rz / rl) * half0;
      const bx = p.x + (rx / rl) * half1, bz = p.z + (rz / rl) * half1;
      pos.push(ax, yAt(ax, az) + lift, az, bx, yAt(bx, bz) + lift, bz);
      uv.push(0, u * len, 1, u * len);
      if (i < n && (!keep || keep(i))) idx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
      vi += 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const road = new THREE.Mesh(ribbon(-W / 2, W / 2, 0), asphalt);
  road.receiveShadow = true;
  road.name = 'road-surface';
  const lineMat = new THREE.MeshStandardMaterial({ color: '#eeeae0', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
  const kerbMat = new THREE.MeshStandardMaterial({ color: '#d9cfbd', roughness: 0.85 });
  const centre = new THREE.Mesh(ribbon(-0.08, 0.08, 0.03, (i) => i % 4 < 2), lineMat); // dashed centre line
  const kerbs = new THREE.Mesh(mergeGeometries([ribbon(W / 2, W / 2 + 0.35, 0.12), ribbon(-W / 2 - 0.35, -W / 2, 0.12)])!, kerbMat);
  kerbs.receiveShadow = true;
  group.add(road, centre, kerbs);

  /* street lamps every ~24 m on the hill side of the road */
  const poleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.07, 0.1, 6, 8).translate(0, 3, 0),
    new THREE.BoxGeometry(0.08, 0.08, 1.4).translate(0, 5.95, -0.65),
  ])!;
  const headGeo = new THREE.BoxGeometry(0.34, 0.1, 0.6).translate(0, 5.88, -1.25);
  const lampSpots: THREE.Matrix4[] = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3();
  for (let d = 30; d < len - 10; d += 24) {
    const u = d / len;
    curve.getPointAt(u, p);
    curve.getTangentAt(u, t);
    const rx = -t.z, rz = t.x, rl = Math.hypot(rx, rz) || 1;
    const x = p.x - (rx / rl) * (W / 2 + 1.1), z = p.z - (rz / rl) * (W / 2 + 1.1);
    const yaw = Math.atan2(-(rx / rl), -(rz / rl)); // arm points over the road
    lampSpots.push(new THREE.Matrix4().compose(new THREE.Vector3(x, yAt(x, z) - 0.2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw + Math.PI), new THREE.Vector3(1, 1, 1)));
  }
  const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: '#2f2b27', roughness: 0.5, metalness: 0.6 }), lampSpots.length);
  const headMat = new THREE.MeshStandardMaterial({ color: '#f6efe0', emissive: '#ffc27a', emissiveIntensity: 0, roughness: 0.4 });
  const heads = new THREE.InstancedMesh(headGeo, headMat, lampSpots.length);
  lampSpots.forEach((m, i) => { poles.setMatrixAt(i, m); heads.setMatrixAt(i, m); });
  poles.castShadow = !lowEnd;
  group.add(poles, heads);

  /* traffic: cars drive in both lanes and loop (they slip out of view inside the car park and far up the hill) */
  const cars: { u: number; dir: 1 | -1; speed: number }[] = [
    { u: 0.12, dir: 1, speed: 8.5 }, { u: 0.58, dir: 1, speed: 9.5 }, { u: 0.35, dir: -1, speed: 9 }, { u: 0.83, dir: -1, speed: 8 },
  ];
  let traffic: THREE.InstancedMesh | null = null;
  if (carGeo && carMat) {
    traffic = new THREE.InstancedMesh(carGeo, carMat, cars.length);
    const cols = ['#2b2f33', '#e9e6df', '#5b6e7a', '#8a1d1d'];
    cars.forEach((_, i) => traffic!.setColorAt(i, new THREE.Color(cols[i])));
    traffic.instanceColor!.needsUpdate = true;
    traffic.frustumCulled = false;
    traffic.name = 'traffic';
    group.add(traffic);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const update = (dt: number) => {
    if (!traffic) return;
    cars.forEach((c, i) => {
      c.u = (c.u + (c.dir * c.speed * dt) / len + 1) % 1;
      curve.getPointAt(c.u, p);
      curve.getTangentAt(c.u, t);
      if (c.dir < 0) t.multiplyScalar(-1);
      const rx = -t.z, rz = t.x, rl = Math.hypot(rx, rz) || 1;
      pos.set(p.x + (rx / rl) * 1.7, 0, p.z + (rz / rl) * 1.7);
      // hidden while inside the car park entrance or at the far end, so the loop never pops in view
      const hide = c.u < 0.035 || c.u > 0.97;
      pos.y = yAt(pos.x, pos.z) - (hide ? 6 : 0.05);
      // pitch with the slope
      const ahead = curve.getPointAt(Math.min(1, Math.max(0, c.u + c.dir * 0.004)));
      const dy = yAt(ahead.x, ahead.z) - yAt(p.x, p.z);
      const pitch = Math.atan2(dy, len * 0.004);
      q.setFromAxisAngle(up, Math.atan2(t.x, t.z)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch));
      m.compose(pos, q, one);
      traffic!.setMatrixAt(i, m);
    });
    traffic.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update, setEvening: (v) => { headMat.emissiveIntensity = v * 2.2; } };
}
