import * as THREE from 'three';
import { heightAt, coastZ, PLATEAU } from './env';

/* "The Lumaral Model": the development presented as a high-detail architectural diorama.
   A compact sculpted island (beach, sea, planted hillside) with cut-away section walls showing earth strata
   and the sea-water column, floating on an ink plinth that carries the LUMARAL wordmark and a clay accent line.
   Everything the camera sees is the development: no horizon to fill, detail where it matters. */

export const ISLAND = { cx: 0, cz: 46, A: 168, B: 160, n: 4 };
export const BASE_Y = -14; // bottom of the section walls / top of the plinth
const PLINTH_H = 9;

/** superellipse "radius" of a point: < 1 inside the island */
export function islandS(x: number, z: number) {
  const dx = Math.abs(x - ISLAND.cx) / ISLAND.A, dz = Math.abs(z - ISLAND.cz) / ISLAND.B;
  return Math.pow(Math.pow(dx, ISLAND.n) + Math.pow(dz, ISLAND.n), 1 / ISLAND.n);
}
export const insideIsland = (x: number, z: number, margin = 0) => islandS(x, z) < 1 - margin / Math.min(ISLAND.A, ISLAND.B);

function boundary(M: number, grow = 0) {
  const pts: [number, number][] = [];
  for (let i = 0; i < M; i++) {
    const t = (i / M) * Math.PI * 2;
    const c = Math.cos(t), s = Math.sin(t);
    const r = 2 / ISLAND.n;
    pts.push([ISLAND.cx + (ISLAND.A + grow) * Math.sign(c) * Math.pow(Math.abs(c), r), ISLAND.cz + (ISLAND.B + grow) * Math.sign(s) * Math.pow(Math.abs(s), r)]);
  }
  return pts;
}
function shapeOf(pts: [number, number][]) {
  const sh = new THREE.Shape();
  // shape is drawn in XY and rotated onto XZ with rotateX(-PI/2) (y -> -z), so mirror z
  pts.forEach(([x, z], i) => (i ? sh.lineTo(x, -z) : sh.moveTo(x, -z)));
  sh.closePath();
  return sh;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------ terrain top ------------------------------ */
export function buildIslandTerrain(lowEnd: boolean) {
  const N = lowEnd ? 180 : 300;
  const x0 = ISLAND.cx - ISLAND.A, x1 = ISLAND.cx + ISLAND.A;
  const z0 = ISLAND.cz - ISLAND.B, z1 = ISLAND.cz + ISLAND.B;
  const pos: number[] = [], col: number[] = [], sand: number[] = [], idx: number[] = [];
  const c = new THREE.Color();
  const sandC = new THREE.Color('#e6d1ad'), wet = new THREE.Color('#c6ad86');
  const scrub = new THREE.Color('#9c9a66'), olive = new THREE.Color('#6b7848'), hill = new THREE.Color('#566640');
  const site = new THREE.Color('#8f9563'), seabed = new THREE.Color('#cbb894');
  const inside: boolean[] = [];
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      let x = x0 + ((x1 - x0) * i) / N;
      let z = z0 + ((z1 - z0) * j) / N;
      const s = islandS(x, z);
      inside.push(s <= 1.0001);
      if (s > 1) { x = ISLAND.cx + (x - ISLAND.cx) / s; z = ISLAND.cz + (z - ISLAND.cz) / s; } // snap to the rim
      const y = heightAt(x, z);
      pos.push(x, y, z);
      const d = coastZ(x) - z;
      if (d < 0) c.copy(seabed).lerp(wet, Math.max(0, 1 + d / 30));
      else if (d < 2) c.copy(wet);
      else if (d < 46) c.copy(sandC).lerp(wet, Math.max(0, 1 - d / 6));
      else {
        const n = 0.5 + 0.5 * Math.sin(x * 0.021 + Math.cos(z * 0.017) * 2.0);
        c.copy(scrub).lerp(olive, 0.35 + n * 0.6).lerp(hill, smooth(120, 330, d));
      }
      const inSite = 1 - smooth(70, 110, Math.max(Math.abs(x) * 0.9, Math.abs(z + 2) * 1.35));
      if (d > 46) c.lerp(site, inSite);
      col.push(c.r, c.g, c.b);
      sand.push(1 - smooth(40, 56, d));
    }
  }
  const P = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const area2 = (a: number, b: number, cI: number) => P(b).sub(P(a)).cross(P(cI).sub(P(a))).length();
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const p = j * (N + 1) + i;
      const quad = [p, p + N + 1, p + 1, p + 1, p + N + 1, p + N + 2];
      for (let t = 0; t < 6; t += 3) {
        const [a, b, cI] = [quad[t], quad[t + 1], quad[t + 2]];
        if (!inside[a] && !inside[b] && !inside[cI]) continue;
        if (area2(a, b, cI) < 1e-3) continue; // no degenerate triangles at the rim (zero normals)
        idx.push(a, b, cI);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSand', new THREE.Float32BufferAttribute(sand, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

/* ------------------------------ section walls ------------------------------ */
export function buildSectionWalls(lowEnd: boolean) {
  const M = lowEnd ? 360 : 720, R = 46;
  const rim = boundary(M);
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const topsoil = new THREE.Color('#4a3f2c'), sandBand = new THREE.Color('#d8c3a0'), clay = new THREE.Color('#b0603b');
  const lime = new THREE.Color('#e9e0cf'), deep = new THREE.Color('#bfb29b');
  const waterTop = new THREE.Color('#3f8f98'), waterDeep = new THREE.Color('#123a52');
  const c = new THREE.Color();
  for (const [x, z] of rim) {
    const g = heightAt(x, z);
    const top = Math.max(g, 0);
    for (let k = 0; k <= R; k++) {
      const t = k / R;
      const y = top + (BASE_Y - top) * Math.pow(t, 0.85);
      pos.push(x, y, z);
      if (y > g + 0.01) {
        // water column between the sea surface and the seabed
        c.copy(waterTop).lerp(waterDeep, Math.min(1, (0 - y) / Math.max(0.5, -g)));
      } else {
        const depth = g - y;
        // strata: topsoil, sand, a band of the brand clay, limestone, darker stone
        if (depth < 0.7) c.copy(topsoil);
        else if (depth < 3.2) c.copy(sandBand).lerp(topsoil, Math.max(0, 1 - (depth - 0.7) / 0.6) * 0.5);
        else if (depth < 3.9) c.copy(clay);
        else if (depth < 9.5) c.copy(lime).lerp(sandBand, 0.15 * Math.sin(depth * 2.1) + 0.1);
        else c.copy(deep);
      }
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < M; i++) {
    const a = i * (R + 1), b = ((i + 1) % M) * (R + 1);
    for (let k = 0; k < R; k++) idx.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }));
  mesh.name = 'section-walls';
  mesh.receiveShadow = true;
  return mesh;
}

/** sea surface clipped to the island outline */
export function buildIslandSea(material: THREE.Material) {
  const geo = new THREE.ShapeGeometry(shapeOf(boundary(256)), 2).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'sea';
  return mesh;
}

/* ------------------------------ plinth + brand ------------------------------ */
function wordmarkTexture(serif: string) {
  const cv = document.createElement('canvas');
  cv.width = 2048; cv.height = 256;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, cv.width, cv.height);
  // sun-over-waves mark
  g.strokeStyle = '#c9653c'; g.lineWidth = 7; g.lineCap = 'round';
  g.beginPath(); g.arc(150, 96, 40, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#f4eee4';
  for (const [yy, a] of [[160, 1], [196, 0.6]] as const) {
    g.globalAlpha = a;
    g.beginPath(); g.moveTo(70, yy);
    g.bezierCurveTo(100, yy - 18, 130, yy - 18, 150, yy); g.bezierCurveTo(170, yy + 18, 200, yy + 18, 230, yy); g.stroke();
  }
  g.globalAlpha = 1;
  g.fillStyle = '#f4eee4';
  g.font = `400 150px ${serif}`;
  g.textBaseline = 'middle';
  const word = 'LUMARAL';
  let x = 300;
  for (const ch of word) { g.fillText(ch, x, 120); x += g.measureText(ch).width + 46; }
  g.fillStyle = '#b4aa9c';
  g.font = `400 46px ${serif}`;
  const sub = 'RESIDENCES  ·  COSTA DEL SOL';
  let x2 = x + 70;
  for (const ch of sub) { g.fillText(ch, x2, 126); x2 += g.measureText(ch).width + 9; }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: cv.width / cv.height };
}

export async function buildPlinth() {
  const group = new THREE.Group();
  group.name = 'plinth';
  const shape = shapeOf(boundary(256, 7));
  const slab = new THREE.ExtrudeGeometry(shape, { depth: PLINTH_H, bevelEnabled: true, bevelThickness: 0.6, bevelSize: 0.6, bevelSegments: 2, curveSegments: 1 });
  slab.rotateX(-Math.PI / 2).translate(0, BASE_Y - PLINTH_H, 0);
  const ink = new THREE.MeshStandardMaterial({ color: '#16262f', roughness: 0.48, metalness: 0.15 });
  group.add(new THREE.Mesh(slab, ink));
  // clay accent line around the top edge of the plinth
  const band = new THREE.ExtrudeGeometry(shapeOf(boundary(256, 7.9)), { depth: 0.55, bevelEnabled: false, curveSegments: 1 });
  band.rotateX(-Math.PI / 2).translate(0, BASE_Y - 1.3, 0);
  group.add(new THREE.Mesh(band, new THREE.MeshStandardMaterial({ color: '#c9653c', roughness: 0.4, metalness: 0.2, emissive: '#5a2210', emissiveIntensity: 0.4 })));
  // wordmark on the sea-facing front of the plinth (wait for the brand font so the canvas uses it)
  try { await document.fonts.load('400 150px Marcellus'); } catch { /* fall back to serif */ }
  const { tex, aspect } = wordmarkTexture("Marcellus, Georgia, serif");
  const h = 6.2;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(h * aspect, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }));
  plane.position.set(ISLAND.cx - 6, BASE_Y - PLINTH_H / 2 - 0.6, ISLAND.cz + ISLAND.B + 7.7);
  plane.name = 'wordmark';
  group.add(plane);
  // soft contact shadow so the model floats above the studio floor
  const sc = document.createElement('canvas');
  sc.width = sc.height = 256;
  const sg = sc.getContext('2d')!;
  const grad = sg.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, 'rgba(10,16,20,0.55)'); grad.addColorStop(0.55, 'rgba(10,16,20,0.22)'); grad.addColorStop(1, 'rgba(10,16,20,0)');
  sg.fillStyle = grad; sg.fillRect(0, 0, 256, 256);
  const shadowTex = new THREE.CanvasTexture(sc);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(ISLAND.A * 2.9, ISLAND.B * 2.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  shadow.position.set(ISLAND.cx, BASE_Y - PLINTH_H - 26, ISLAND.cz);
  shadow.name = 'float-shadow';
  group.add(shadow);
  return group;
}

export const ISLAND_PLATEAU = PLATEAU;
