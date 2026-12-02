/* The Blender world, live: what blender/export_web.py baked and exported (published to public/world/ by
   scripts/publish-world.mjs), assembled in three.js.

   - Buildings, site, planting beds, road, walls and the terrain carry Cycles bakes: a colour atlas and a
     lighting atlas (the evening sun, every shadow, bounce light). colour x light, then AgX: the renders' look.
   - Plants, palms, cypresses, loungers, cars, boats are instanced from one mesh per kind at three levels of
     detail. Every frame (when the camera moves) each instance is tested against the view: outside it, it is
     not drawn; near the camera it gets the detailed mesh, further away lighter ones. Each instance carries
     how much evening sun reaches it (ray cast in Blender) so a tree in a building's shadow stays in shade.
   - Glass, lamps, the pool and the sea are live materials lit by the Cycles sky. */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { blenderMaterial, terrainMaterial, setAnisotropy, BLENDER_MATS, matKey } from './materials';

export interface Manifest {
  instances?: { file: string; stride: number; count: number };
  protos?: { name: string; kind: string; file: string; start: number; count: number; tris: number; radius: number; tint: [number[], number[]] | null; lods: string[]; crown?: number }[];
  sun?: { dir: number[]; color: number[]; energy: number };
  sky?: { file: string; strength: number };
  static: Record<string, { glb: string; albedo?: string; light?: string; live: string | null }>;
  pool?: { glb: string };
  terrain?: { glb: string; near?: Win; far?: Win; bounds?: number[] };
}
interface Win { albedo: string; light: string; x0: number; x1: number; z0: number; z1: number }

const BASE = import.meta.env.BASE_URL + 'world/';

/* --------------------------------------------------------------------------------- shaders -- */
const DECODE = /* glsl */ `
  // lighting atlases store y = (L / (1 + L)) ^ (1 / 2.2) in 8 bits (blender/export_web.py)
  vec3 decodeLight(vec3 e) { vec3 y = pow(e, vec3(2.2)); return y / max(vec3(1.0) - y, vec3(0.004)); }
`;
const bakedVS = /* glsl */ `
  varying vec2 vUv;
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }`;
const bakedFS = /* glsl */ `
  uniform sampler2D uAlbedo, uLight;
  uniform float uGain;
  varying vec2 vUv;
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  ${DECODE}
  void main() {
    #include <logdepthbuf_fragment>
    vec3 a = texture2D(uAlbedo, vUv).rgb;
    vec3 L = decodeLight(texture2D(uLight, vUv).rgb);
    gl_FragColor = vec4(a * L * uGain, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;
const terrainVS = /* glsl */ `
  varying vec3 vWorld;
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }`;
const terrainFS = /* glsl */ `
  uniform sampler2D uNearA, uNearL, uFarA, uFarL;
  uniform vec4 uNear, uFar; // x0, x1, z0, z1 (three.js metres)
  uniform float uGain;
  varying vec3 vWorld;
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  ${DECODE}
  vec2 win(vec4 w) { return vec2((vWorld.x - w.x) / (w.y - w.x), (w.w - vWorld.z) / (w.w - w.z)); }
  void main() {
    #include <logdepthbuf_fragment>
    vec2 un = win(uNear), uf = win(uFar);
    // the near bake inside its window, fading to the far one over its last 6 percent
    vec2 e = min(un, 1.0 - un);
    float k = smoothstep(0.0, 0.06, min(e.x, e.y));
    vec3 a = mix(texture2D(uFarA, uf).rgb, texture2D(uNearA, un).rgb, k);
    vec3 L = mix(decodeLight(texture2D(uFarL, uf).rgb), decodeLight(texture2D(uNearL, un).rgb), k);
    gl_FragColor = vec4(a * L * uGain, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/* instanced meshes: the direct sun scaled by how much of it reaches this instance */
const withSun = (m: THREE.Material) => {
  // chained after any patch the material already has (the Blender rock material's box projection)
  const prev = m.onBeforeCompile.bind(m), prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSun;\nvarying float vSun;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSun = aSun;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSun;')
      .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= vSun;');
  };
  m.customProgramCacheKey = () => 'sun-' + prevKey();
  return m;
};

/* a far level for a tree or shrub: its crown as one displaced low-poly volume (+ a trunk for trees) */
const FOLIAGE = new THREE.Color().setRGB(0.13, 0.16, 0.085); // the olive model's foliage, on average (linear)
const BARK = new THREE.Color().setRGB(0.20, 0.16, 0.12);
// crown: where the crown starts, as a fraction of the height (the umbrella pine's is high: manifest 'crown')
function canopyLod(near: THREE.Mesh[], shrub: boolean, crownAt = 0.36): THREE.Mesh[] {
  const box = new THREE.Box3();
  near.forEach((m) => { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!); });
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const bottom = shrub ? box.min.y : box.min.y + size.y * crownAt, top = box.max.y;
  const crown = new THREE.IcosahedronGeometry(1, 1);
  const pos = crown.getAttribute('position') as THREE.BufferAttribute, p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const k = 1 + 0.16 * Math.sin(p.x * 5.1 + p.y * 3.7) * Math.cos(p.z * 4.3 - p.y * 2.9); // lumpy, not a ball
    pos.setXYZ(i, p.x * k, p.y * k, p.z * k);
  }
  crown.scale(size.x * 0.46, (top - bottom) / 2, size.z * 0.46);
  crown.translate(c.x, (top + bottom) / 2, c.z);
  crown.computeVertexNormals();
  const crownMat = withSun(new THREE.MeshStandardMaterial({ color: FOLIAGE, roughness: 0.95 }));
  const out: THREE.Mesh[] = [new THREE.Mesh(crown, crownMat)];
  if (!shrub) {
    const trunk = new THREE.CylinderGeometry(size.x * 0.035, size.x * 0.05, bottom - box.min.y + size.y * 0.08, 5, 1, true);
    trunk.translate(c.x, box.min.y + (bottom - box.min.y) / 2, c.z);
    out.push(new THREE.Mesh(trunk, withSun(new THREE.MeshStandardMaterial({ color: BARK, roughness: 1 }))));
  }
  return out;
}

/* the sky's colour just above the horizon (the haze colour), averaged around the whole panorama */
function horizonColour(sky: THREE.DataTexture): THREE.Color {
  const { data, width, height } = sky.image as { data: ArrayLike<number>; width: number; height: number };
  const half = data instanceof Uint16Array;
  const val = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(data[i]) : data[i]);
  const band = (r0: number, r1: number) => {
    const c = [0, 0, 0]; let n = 0;
    for (let r = r0; r < r1; r++) for (let x = 0; x < width; x += 4) { const i = (r * width + x) * 4; c[0] += val(i); c[1] += val(i + 1); c[2] += val(i + 2); n++; }
    return c.map((v) => v / n);
  };
  const a = band(Math.floor(height * 0.44), Math.floor(height * 0.49)), b = band(Math.floor(height * 0.51), Math.floor(height * 0.56));
  const sky_ = a[0] + a[1] + a[2] > b[0] + b[1] + b[2] ? a : b; // the band above the horizon is the brighter one
  return new THREE.Color().setRGB(sky_[0], sky_[1], sky_[2]);
}

/* grass on the lawns: blades (thin triangles, no transparency, so ambient occlusion stays clean) scattered over the
   site's lawn faces, in 10 m cells drawn only near the camera; further away the lawn material carries the grass */
function growGrass(scene: THREE.Scene, lawns: THREE.Mesh[], reach: number) {
  const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  // one tuft: 9 blades around a 0.2 m disc, dark at the base, sun-bleached at the tips
  const pos: number[] = [], col: number[] = [], nor: number[] = [];
  const base = new THREE.Color().setRGB(0.07, 0.12, 0.035), tipA = new THREE.Color().setRGB(0.26, 0.36, 0.10), tipB = new THREE.Color().setRGB(0.40, 0.42, 0.16);
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * 0.2, x = Math.cos(a) * r, z = Math.sin(a) * r;
    const w = 0.012 + rnd() * 0.012, h = 0.10 + rnd() * 0.16, ba = rnd() * Math.PI, lean = 0.04 + rnd() * 0.08, la = rnd() * Math.PI * 2;
    const dx = Math.cos(ba) * w, dz = Math.sin(ba) * w;
    pos.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + Math.cos(la) * lean, h, z + Math.sin(la) * lean);
    const tip = tipA.clone().lerp(tipB, rnd() * 0.6);
    col.push(base.r, base.g, base.b, base.r, base.g, base.b, tip.r, tip.g, tip.b);
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0); // lit like the ground they grow from
  }
  const tuft = new THREE.BufferGeometry();
  tuft.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  tuft.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  tuft.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 });
  // scatter over the lawn triangles (area-weighted), into cells
  const DENS = 14 * Math.min(1, reach + 0.2), CELL = 10;
  const cells = new Map<string, number[]>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const m of lawns) {
    const g = m.geometry, P = g.getAttribute('position'), I = g.getIndex();
    const tri = I ? I.count / 3 : P.count / 3;
    for (let t = 0; t < tri; t++) {
      const ia = I ? I.getX(t * 3) : t * 3, ib = I ? I.getX(t * 3 + 1) : t * 3 + 1, ic = I ? I.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(P, ia).applyMatrix4(m.matrixWorld); b.fromBufferAttribute(P, ib).applyMatrix4(m.matrixWorld); c.fromBufferAttribute(P, ic).applyMatrix4(m.matrixWorld);
      const area = e1.subVectors(b, a).cross(e2.subVectors(c, a)).length() / 2;
      if (area < 1e-4 || e1.normalize().y < 0.9) continue; // the lawn's top, not its edges
      const n = Math.floor(area * DENS + rnd());
      for (let k = 0; k < n; k++) {
        let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
        p.copy(a).addScaledVector(e1.subVectors(b, a), u).addScaledVector(e2.subVectors(c, a), v);
        const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL);
        let arr = cells.get(key); if (!arr) cells.set(key, (arr = []));
        arr.push(p.x, p.y + 0.005, p.z, rnd() * Math.PI * 2, 0.8 + rnd() * 0.6);
      }
    }
  }
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), t = new THREE.Vector3();
  const tint = new THREE.Color();
  const meshes: { m: THREE.InstancedMesh; c: THREE.Vector3 }[] = [];
  for (const arr of cells.values()) {
    const n = arr.length / 5;
    const im = new THREE.InstancedMesh(tuft, mat, n);
    const cc = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const o = i * 5;
      M.compose(t.set(arr[o], arr[o + 1], arr[o + 2]), q.setFromAxisAngle(up, arr[o + 3]), s.set(arr[o + 4], arr[o + 4] * (0.8 + (i % 5) * 0.1), arr[o + 4]));
      im.setMatrixAt(i, M);
      im.setColorAt(i, tint.setRGB(0.85 + (i % 7) * 0.035, 0.95 + (i % 3) * 0.03, 0.85));
      cc.x += arr[o]; cc.y += arr[o + 1]; cc.z += arr[o + 2];
    }
    im.computeBoundingSphere(); im.receiveShadow = true; // visible until the first frame, so its shader compiles with the rest
    scene.add(im);
    meshes.push({ m: im, c: cc.divideScalar(n) });
  }
  const near = 32 * reach;
  return {
    blades: meshes.reduce((s_, x) => s_ + x.m.count, 0) * 9,
    update(cam: THREE.PerspectiveCamera) { for (const x of meshes) x.m.visible = x.c.distanceTo(cam.position) < near + CELL; },
  };
}

/* ------------------------------------------------------------------------------- instancing -- */
export interface Instancer { update(cam: THREE.PerspectiveCamera, frustum: THREE.Frustum): boolean; setLod(level: number, parts: THREE.Mesh[]): void; drawn: number; perLevel: number[] }
const KIND_DIST: Record<string, [number, number, number]> = {
  // metres to the end of LOD 0 / 1 / 2 (beyond: not drawn)
  tree: [60, 130, 2400], shrub: [45, 70, 1800], rock: [140, 140, 1800], car: [70, 260, 700],
  boat: [220, 1400, 4200], prop: [45, 160, 420], clump: [260, 260, 260],
};
function makeInstancer(scene: THREE.Scene, reach: number, kind: string, lods: THREE.Mesh[][], data: Float32Array, stride: number,
  start: number, count: number, radius: number, tint: [number[], number[]] | null): Instancer {
  const dist = (KIND_DIST[kind] ?? KIND_DIST.prop).map((d) => d * reach);
  const mats = new Float32Array(count * 16), centre = new Float32Array(count * 4), sun = new Float32Array(count), col = new Float32Array(count * 3);
  const ta = tint ? new THREE.Color().setRGB(tint[0][0], tint[0][1], tint[0][2]) : null, tb = tint ? new THREE.Color().setRGB(tint[1][0], tint[1][1], tint[1][2]) : null;
  const box = new THREE.Box3();
  lods[0].forEach((m) => { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!); });
  const c0 = box.getCenter(new THREE.Vector3()), r0 = Math.max(radius, box.getSize(new THREE.Vector3()).length() / 2);
  const M = new THREE.Matrix4(), p = new THREE.Vector3(), tmpC = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const o = (start + i) * stride, d = data;
    // 3x4 column-major affine -> 4x4
    const e = mats.subarray(i * 16, i * 16 + 16);
    e.set([d[o], d[o + 1], d[o + 2], 0, d[o + 3], d[o + 4], d[o + 5], 0, d[o + 6], d[o + 7], d[o + 8], 0, d[o + 9], d[o + 10], d[o + 11], 1]);
    M.fromArray(e);
    p.copy(c0).applyMatrix4(M);
    centre.set([p.x, p.y, p.z, r0 * M.getMaxScaleOnAxis()], i * 4);
    sun[i] = 0.12 + 0.88 * d[o + 12];
    if (ta && tb) tmpC.copy(ta).lerp(tb, d[o + 13]); else tmpC.setRGB(1, 1, 1);
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  // one set of instance buffers per level, shared by the level's meshes (a model may have several materials)
  const levels = lods.map((parts, level) => {
    const matrix = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16);
    const color = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const sunA = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    [matrix, color, sunA].forEach((a) => a.setUsage(THREE.DynamicDrawUsage));
    const makeMeshes = (items: THREE.Mesh[]) => items.map((m) => {
      const g = m.geometry.clone(); g.setAttribute('aSun', sunA); // fallback levels share a source mesh, not instance attributes
      const im = new THREE.InstancedMesh(g, m.material, count);
      im.instanceMatrix = matrix; im.instanceColor = color;
      im.frustumCulled = false; im.count = 0;
      im.receiveShadow = true;
      im.castShadow = level < 2 && kind !== 'clump' && kind !== 'grass';
      scene.add(im);
      return im;
    });
    return { meshes: makeMeshes(parts), makeMeshes, matrix, color, sunA, n: 0 };
  });
  const sph = new THREE.Sphere();
  let lastPos = new THREE.Vector3(1e9, 0, 0), lastQ = new THREE.Quaternion(), lastFov = 0;
  const api: Instancer = {
    drawn: 0, perLevel: [],
    setLod(level, parts) {
      const l = levels[level]; if (!l) return;
      l.meshes.forEach((m) => { scene.remove(m); m.geometry.dispose(); });
      l.meshes = l.makeMeshes(parts);
      l.meshes.forEach((m) => (m.count = l.n));
      lastPos.set(1e9, 0, 0); // rebuild instance ranges on the next frame
    },
    update(cam, frustum) {
      // nothing to do while the camera is still
      if (cam.position.distanceToSquared(lastPos) < 1e-4 && cam.quaternion.angleTo(lastQ) < 1e-4 && cam.fov === lastFov) return false;
      lastPos.copy(cam.position); lastQ.copy(cam.quaternion); lastFov = cam.fov;
      levels.forEach((l) => (l.n = 0));
      const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
      // far views (high up) keep detail a little further out
      const k = 1 + Math.min(1.5, Math.max(0, cy - 40) / 160);
      const L = levels.length;
      for (let i = 0; i < count; i++) {
        const q = i * 4;
        sph.center.set(centre[q], centre[q + 1], centre[q + 2]); sph.radius = centre[q + 3];
        const dd = Math.hypot(centre[q] - cx, centre[q + 1] - cy, centre[q + 2] - cz) - sph.radius;
        if (dd > dist[2] * k) continue;
        if (!frustum.intersectsSphere(sph)) continue;
        let lv = dd < dist[0] * k ? 0 : dd < dist[1] * k ? 1 : 2;
        if (lv >= L) lv = L - 1;
        const l = levels[lv], n = l.n++;
        (l.matrix.array as Float32Array).set(mats.subarray(i * 16, i * 16 + 16), n * 16);
        (l.color.array as Float32Array).set(col.subarray(i * 3, i * 3 + 3), n * 3);
        (l.sunA.array as Float32Array)[n] = sun[i];
      }
      let drawn = 0;
      for (const l of levels) {
        for (const m of l.meshes) m.count = l.n;
        drawn += l.n;
        if (l.n) {
          l.matrix.clearUpdateRanges(); l.matrix.addUpdateRange(0, l.n * 16); l.matrix.needsUpdate = true;
          l.color.clearUpdateRanges(); l.color.addUpdateRange(0, l.n * 3); l.color.needsUpdate = true;
          l.sunA.clearUpdateRanges(); l.sunA.addUpdateRange(0, l.n); l.sunA.needsUpdate = true;
        }
      }
      api.drawn = drawn; api.perLevel = levels.map((l) => l.n);
      return true;
    },
  };
  return api;
}

/* ------------------------------------------------------------------------------------ world -- */
export interface LiveWorld {
  update(cam: THREE.PerspectiveCamera, dt: number, focus: THREE.Vector3): void;
  loadDetails(): void;
  loadInterior(): void;
  sunDir: THREE.Vector3;
  /** what the drag-to-look camera must not go under (terrain + site, coarse) */
  groundAt(x: number, z: number): number;
  stats(): { instances: number; byKind: Record<string, string> };
}

/** tier: 'high' (4K shadows, full reach), 'mid', 'low' (phones: 1K shadows, detail and draw distances x0.6) */
export async function loadWorld(renderer: THREE.WebGLRenderer, scene: THREE.Scene, tier: 'high' | 'mid' | 'low', progress: (p: number) => void, interiorPoints: number[][] = []): Promise<LiveWorld> {
  const hi = tier === 'high';
  const reach = tier === 'low' ? 0.6 : 1;
  const M: Manifest = await (await fetch(BASE + 'manifest.json')).json();
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const texLoader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  let done = 0, total = 0;
  const step = <T,>(p: Promise<T>) => { total++; return p.then((v) => { done++; progress(done / total); return v; }); };
  const glb = (f: string) => step(loader.loadAsync(BASE + f) as Promise<GLTF>);
  const tex = (f: string, srgb: boolean, flipY: boolean, mips = true) => step(texLoader.loadAsync(BASE + f).then((t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.flipY = flipY; t.anisotropy = maxAniso; t.generateMipmaps = mips;
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.needsUpdate = true; return t;
  }));
  const albedoFile = (f: string) => (hi ? f : f.replace('.webp', '-2k.webp'));

  /* sky: the Cycles sky, as background and as the light for everything live */
  const SUN = M.sun ?? { dir: [-0.787, 0.233, 0.571], color: [1, 0.58, 0.31], energy: 6 };
  const sunDir = new THREE.Vector3().fromArray(SUN.dir).normalize();
  const skyP = M.sky ? step(new HDRLoader().loadAsync(BASE + M.sky.file)) : null;

  /* static: baked (export_web.py --bake), or the Blender materials rebuilt live from their names */
  setAnisotropy(maxAniso);
  const liveMats = new Map<string, THREE.Material>();
  const lawns: THREE.Mesh[] = [];
  const fallback = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.5, 0.48, 0.45), roughness: 0.85 });
  const staticP = Object.entries(M.static).map(async ([, g]) => {
    const baked = !!(g.albedo && g.light);
    const [gl, a, l, live] = await Promise.all([glb(g.glb), baked ? tex(albedoFile(g.albedo!), true, false) : null, baked ? tex(g.light!, false, false) : null, g.live ? glb(g.live) : null]);
    const bakedMat = baked ? new THREE.ShaderMaterial({ vertexShader: bakedVS, fragmentShader: bakedFS, uniforms: { uAlbedo: { value: a }, uLight: { value: l }, uGain: { value: 1 } } }) : null;
    gl.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = (m.material as THREE.Material).name || '';
      const nm = name.toLowerCase();
      if (bakedMat) { m.material = nm.startsWith('lamp') || nm.includes('glow') ? lampMat : bakedMat; return; }
      // the road surface came out of the web scene with an unnamed material
      const key = m.name.toLowerCase().includes('road') && !BLENDER_MATS[matKey(name)] ? 'asphalt__road' : name;
      let mat = liveMats.get(key);
      if (!mat) { mat = blenderMaterial(key) ?? fallback; liveMats.set(key, mat); }
      m.material = mat;
      m.castShadow = m.receiveShadow = true;
      if (matKey(key) === 'lawn') lawns.push(m);
    });
    scene.add(gl.scene);
    if (live) {
      live.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = glassMat; m.renderOrder = 2; } });
      scene.add(live.scene);
    }
  });
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.42).multiplyScalar(3) });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xc9d8dc, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false, envMapIntensity: 1.4 });
  glassMat.name = 'glass';

  /* terrain */
  const T = M.terrain;
  const terrainP = !T ? Promise.resolve(null) : !(T.near && T.far) ? glb(T.glb).then((g): THREE.Mesh | null => {
    // not baked: the terrain's own colours through the Blender terrain material, lit live
    const mat = terrainMaterial();
    let mesh: THREE.Mesh | null = null;
    g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) { mesh = o as THREE.Mesh; mesh.material = mat; mesh.receiveShadow = true; mesh.castShadow = true; } });
    scene.add(g.scene);
    return mesh as THREE.Mesh | null;
  }) : Promise.all([glb(T.glb), tex(albedoFile(T.near!.albedo), true, true), tex(T.near!.light, false, true), tex(albedoFile(T.far!.albedo), true, true), tex(T.far!.light, false, true)]).then(([g, na, nl, fa, fl]): THREE.Mesh | null => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: terrainVS, fragmentShader: terrainFS,
      uniforms: {
        uNearA: { value: na }, uNearL: { value: nl }, uFarA: { value: fa }, uFarL: { value: fl }, uGain: { value: 1 },
        uNear: { value: new THREE.Vector4(T.near!.x0, T.near!.x1, T.near!.z0, T.near!.z1) }, uFar: { value: new THREE.Vector4(T.far!.x0, T.far!.x1, T.far!.z0, T.far!.z1) },
      },
    });
    let mesh: THREE.Mesh | null = null;
    g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) { mesh = o as THREE.Mesh; mesh.material = mat; } });
    scene.add(g.scene);
    return mesh as THREE.Mesh | null;
  });

  /* water */
  const waterNormal = texLoader.load(import.meta.env.BASE_URL + 'textures/water_nor_512.webp', (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; });
  const seaN = waterNormal.clone(); seaN.repeat.set(900, 900);
  // the sea's colour from its depth, as the Blender sea material (blender/scenery.py): turquoise over the sand at
  // the shore, teal, then the open sea's blue; a broken line of surf where it meets the beach
  const seaMat = new THREE.MeshStandardMaterial({ roughness: 0.07, metalness: 0.0, normalMap: seaN, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.0 });
  seaMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeaW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeaW = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSeaW;
        vec3 shallows(vec3 w) {
          float x = w.x;
          // the shoreline (build_world.coast_z) and the seabed's fall (height_at: 0.16 m per metre offshore)
          float cz = 150.0 + 26.0 * sin(x * 0.0021 + 0.4) + 10.0 * sin(x * 0.0063 + 1.3) + 4.0 * sin(x * 0.017)
                   + smoothstep(430.0, 1150.0, abs(x)) * 820.0;
          float off = max(w.z - cz, 0.0);
          float t = 1.0 - exp(-(min(off * 0.16, 26.0) + 0.4) / 5.0);
          vec3 c = t < 0.45 ? mix(vec3(0.075, 0.30, 0.29), vec3(0.025, 0.15, 0.17), t / 0.45)
                            : mix(vec3(0.025, 0.15, 0.17), vec3(0.012, 0.075, 0.11), (t - 0.45) / 0.55);
          float n = 0.5 + 0.5 * sin(w.x * 0.35 + sin(w.z * 0.5) * 2.0) * cos(w.z * 0.3 + w.x * 0.11);
          return mix(c, vec3(0.75, 0.78, 0.76), (1.0 - smoothstep(0.0, 3.5, off)) * smoothstep(0.42, 0.62, n));
        }`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( shallows(vSeaW), opacity );');
  };
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2), seaMat);
  sea.position.y = 0.0; sea.renderOrder = -1;
  scene.add(sea);
  const poolN = waterNormal.clone(); poolN.repeat.set(6, 3);
  const poolP = M.pool ? glb(M.pool.glb).then((g) => {
    g.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.material = new THREE.MeshStandardMaterial({ color: 0x2e9fb0, roughness: 0.03, metalness: 0, normalMap: poolN, normalScale: new THREE.Vector2(0.12, 0.12), envMapIntensity: 1.1 }); });
    scene.add(g.scene);
  }) : Promise.resolve();

  /* instances */
  const instP = !M.instances ? Promise.resolve(new Float32Array(0)) : step(fetch(BASE + M.instances.file).then((r) => r.arrayBuffer()).then((b) => new Float32Array(b)));
  const meshParts = (g: GLTF) => {
      const out: THREE.Mesh[] = [];
      g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        // bake any node transform into the geometry: instances carry the full model matrix. Meshopt models are
        // quantised (16-bit positions, the scale lives on the node): back to floats first, or the transform
        // would clamp the metres into the integer range
        const geo = m.geometry.clone();
        for (const key of ['position', 'normal']) {
          const a = geo.getAttribute(key) as THREE.BufferAttribute | undefined;
          if (!a || (!a.normalized && a.array instanceof Float32Array)) continue;
          const f = new Float32Array(a.count * 3);
          for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
          geo.setAttribute(key, new THREE.BufferAttribute(f, 3));
        }
        geo.applyMatrix4(m.matrixWorld);
        const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => {
          const s = x as THREE.MeshStandardMaterial;
          // glazing: the live glass (Blender's transmissive glass would need three.js's costly transmission pass)
          if ((s.name || '').toLowerCase().includes('glass')) return glassMat;
          if (s.map) s.map.anisotropy = maxAniso;
          if ((s as THREE.MeshStandardMaterial).isMeshStandardMaterial) { s.envMapIntensity = 1; if (s.metalness > 0.5 && !s.metalnessMap) s.metalness = 0.1; }
          const bm = BLENDER_MATS[matKey(s.name || '')] && !BLENDER_MATS[matKey(s.name)].emit ? blenderMaterial(s.name) : null;
          return withSun(bm ?? s);
        });
        out.push(new THREE.Mesh(geo, mats.length === 1 ? mats[0] : mats));
      });
    return out;
  };
  const data = await instP, stride = M.instances?.stride ?? 14;
  const interior = new THREE.Box3().setFromPoints(interiorPoints.map((p) => new THREE.Vector3().fromArray(p))).expandByVector(new THREE.Vector3(3, 3, 3));
  const isInterior = (p: NonNullable<Manifest['protos']>[number]) => p.count > 0 && !interior.isEmpty() && Array.from({ length: p.count }, (_, i) => {
    const o = (p.start + i) * stride; return interior.containsPoint(new THREE.Vector3(data[o + 9], data[o + 10], data[o + 11]));
  }).every(Boolean);
  const definitions = (M.protos ?? []).map((p) => ({ p, inside: isInterior(p) }));
  const baseP = definitions.map(async ({ p, inside }) => {
    if (inside || !p.count || !p.lods?.length) return null;
    // The exported palm's lowest level loses its fronds, so its middle mesh is the lightest usable one.
    const first = p.kind === 'tree' && p.name.startsWith('palm') && p.lods.length > 1 ? p.lods.length - 2 : p.lods.length - 1;
    const light = meshParts(await glb(p.lods[first]));
    const parts = p.lods.map(() => light);
    // Leaf meshes vanish in the exported low LOD; a simple canopy remains visible from frame one.
    if ((p.kind === 'tree' || p.kind === 'shrub') && p.lods.length > 2 && !p.name.startsWith('cypress') && !p.name.startsWith('palm')) parts[2] = canopyLod(light, p.kind === 'shrub', p.crown);
    return parts;
  });

  const [sky, terrain, baseParts] = await Promise.all([skyP, terrainP, Promise.all(baseP), Promise.all(staticP), poolP]);
  if (sky) {
    sky.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = sky;
    // the panorama's sun glow (u = 0.348 at the horizon) on the sun's bearing: measured, 161.1 degrees
    const rot = THREE.MathUtils.degToRad(161.1);
    scene.backgroundRotation.set(0, rot, 0);
    scene.environmentRotation.set(0, rot, 0);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromEquirectangular(sky).texture;
    pm.dispose();
    // aerial haze: far hills and sea fade towards the sky's own horizon colour (measured from the panorama)
    scene.fog = new THREE.FogExp2(horizonColour(sky), tier === 'low' ? 0.00035 : 0.0004);
  }
  // the bounce light Cycles gets from the sunlit ground: warm light into eaves, balcony soffits and shade
  scene.add(new THREE.HemisphereLight(0x000000, new THREE.Color().setRGB(0.55, 0.38, 0.24), 1.0));
  const instancers = definitions.map(({ p }, k) => baseParts[k] ? makeInstancer(scene, reach, p.kind, baseParts[k]!, data, stride, p.start, p.count, p.radius, p.tint) : null);
  const fineJobs: (() => Promise<void>)[] = [], interiorJobs: (() => Promise<void>)[] = [];
  let activeLoads = 0, detailsStarted = false, interiorStarted = false;
  const drain = () => {
    while (activeLoads < 2 && ((interiorStarted && interiorJobs.length) || (detailsStarted && fineJobs.length))) {
      const job = (interiorStarted && interiorJobs.shift()) || fineJobs.shift()!;
      activeLoads++;
      job().catch((e) => console.warn('World prototype failed to load', e)).finally(() => { activeLoads--; drain(); });
    }
  };
  definitions.forEach(({ p, inside }, k) => {
    if (!p.count || !p.lods?.length) return;
    const addFine = () => {
      for (let lv = p.lods.length - 2; lv >= 0; lv--) {
        if (lv === 1 && ((p.kind === 'tree' || p.kind === 'shrub') && !p.name.startsWith('cypress'))) continue;
        fineJobs.push(async () => {
        const parts = meshParts(await loader.loadAsync(BASE + p.lods[lv]));
        const inst = instancers[k]; if (!inst) return;
        inst.setLod(lv, parts);
        // The middle band of leafy plants keeps the full crown. Palms keep their middle mesh in the far band.
        // ... and the far canopy volume is rebuilt from the full model (the light one has lost most of its leaves,
        // so its box undersizes the crown)
        if (lv === 0 && (p.kind === 'tree' || p.kind === 'shrub') && !p.name.startsWith('cypress') && !p.name.startsWith('palm')) {
          inst.setLod(1, parts);
          if (p.lods.length > 2) inst.setLod(2, canopyLod(parts, p.kind === 'shrub', p.crown));
        }
        if (lv === 1 && p.name.startsWith('palm') && p.kind === 'tree') inst.setLod(2, parts);
        renderer.shadowMap.needsUpdate = true;
        });
      }
    };
    if (inside) interiorJobs.push(async () => {
      const light = meshParts(await loader.loadAsync(BASE + p.lods[p.lods.length - 1]));
      instancers[k] = makeInstancer(scene, reach, p.kind, p.lods.map(() => light), data, stride, p.start, p.count, p.radius, p.tint);
      addFine(); drain();
    });
    else addFine();
  });
  scene.updateMatrixWorld(true);
  const grass = growGrass(scene, lawns, reach);

  /* the live light: the Blender sun, same direction, colour and strength */
  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(SUN.color[0], SUN.color[1], SUN.color[2]), SUN.energy);
  sun.position.copy(sunDir).multiplyScalar(500);
  scene.add(sun, sun.target);
  // one shadow map around what the camera looks at, redrawn only when that moves (the sun does not)
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = true;
  const sm = hi ? 4096 : tier === 'mid' ? 2048 : 1024;
  sun.shadow.mapSize.set(sm, sm);
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.05; sun.shadow.radius = 3; // soft edges, like a 0.6 degree sun disc
  const sc = sun.shadow.camera; sc.near = 1; sc.far = 2400;
  const lastFocus = new THREE.Vector3(1e9, 0, 0); let lastHalf = 0;
  const placeShadow = (focus: THREE.Vector3, dist: number) => {
    const half = THREE.MathUtils.clamp(dist * 0.75, 50, 380);
    if (focus.distanceTo(lastFocus) < half * 0.06 && Math.abs(half - lastHalf) < half * 0.12) return;
    lastFocus.copy(focus); lastHalf = half;
    sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(sunDir, 1200);
    sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.updateProjectionMatrix();
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  };

  /* the ground under the free camera: one ray down the terrain + site */
  const groundRay = new THREE.Raycaster(); const down = new THREE.Vector3(0, -1, 0); const from = new THREE.Vector3();
  const groundAt = (x: number, z: number) => {
    if (!terrain) return 0;
    from.set(x, 2000, z); groundRay.set(from, down);
    const h = groundRay.intersectObject(terrain, false)[0];
    return h ? h.point.y : 0;
  };

  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  let t = 0;
  return {
    sunDir,
    groundAt,
    loadDetails() { if (detailsStarted) return; detailsStarted = true; drain(); },
    loadInterior() { if (interiorStarted) return; interiorStarted = true; drain(); },
    update(cam, dt, focus) {
      t += dt;
      placeShadow(focus, cam.position.distanceTo(focus));
      seaN.offset.set(t * 0.004, t * 0.0025);
      poolN.offset.set(t * 0.01, -t * 0.006);
      cam.updateMatrixWorld();
      pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv);
      for (const i of instancers) if (i?.update(cam, frustum)) renderer.shadowMap.needsUpdate = true;
      grass.update(cam);
    },
    stats: () => ({ instances: instancers.reduce((s, i) => s + (i?.drawn ?? 0), 0), byKind: Object.fromEntries(definitions.map(({ p }, k) => [p.name, (instancers[k]?.perLevel.join('/') ?? 'deferred') + ' of ' + p.count])) }),
  };
}
