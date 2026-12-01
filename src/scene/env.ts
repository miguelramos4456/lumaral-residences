import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/*  World layout. 1 unit = 1 metre. Sea is +Z (south), inland is -Z.   */
/* ------------------------------------------------------------------ */
export const PLATEAU = 6;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* A sheltered bay: gentle shoreline in front of the site, rocky headlands closing it on both
   sides, and a mountain amphitheatre behind. The world stops at ~1.8 km; fog takes it to the horizon. */
export function coastZ(x: number) {
  const ax = Math.abs(x);
  return 150 + 26 * Math.sin(x * 0.0021 + 0.4) + 10 * Math.sin(x * 0.0063 + 1.3) + 4 * Math.sin(x * 0.017) + smooth(430, 1150, ax) * 820;
}

// cheap smooth value-ish noise in ~[-1, 1]
function noise(x: number, z: number) {
  return (
    0.55 * Math.sin(x * 1.13 + Math.sin(z * 0.71) * 1.7) * Math.cos(z * 0.93 + Math.sin(x * 0.57) * 1.3) +
    0.3 * Math.sin(x * 2.31 - z * 1.77 + 1.1) +
    0.15 * Math.sin(x * 2.9 + Math.cos(z * 2.3) * 1.5)
  );
}

export const WORLD = 1800; // half-size of the terrain in metres

export function heightAt(x: number, z: number) {
  const d = coastZ(x) - z; // > 0 on land
  if (d < 0) return Math.max(-26, d * 0.16) - 0.4;
  const ax = Math.abs(x);
  let h = smooth(0, 48, d) * PLATEAU;
  // foothills climbing behind the development (kept modest so the residences stay the hero)
  const ridged = (u: number, v2: number) => 1 - Math.abs(noise(u, v2));
  h += smooth(150, 650, d) * (62 + 30 * noise(x * 0.0019, z * 0.0019) + 9 * noise(x * 0.007, z * 0.007));
  // the mountain backdrop: ridgelines and ravines from ridged noise, plus small-scale relief
  const mtn = smooth(520, 1250, d);
  h += mtn * (120 + 55 * noise(x * 0.0011 + 3.0, z * 0.0011) + 38 * ridged(x * 0.0035, z * 0.0035) ** 2 + 10 * noise(x * 0.012, z * 0.012));
  // ravines cut down the slopes (valleys that run inland)
  h -= smooth(200, 900, d) * 22 * Math.pow(1 - ridged(x * 0.004 + 1.7, z * 0.0012), 3);
  // rocky headlands rise straight out of the sea on both sides of the bay
  const head = smooth(380, 760, ax);
  h += head * smooth(0, 90, d) * (48 + 26 * noise(x * 0.004, z * 0.004) + 10 * ridged(x * 0.015, z * 0.015));
  // gentle undulation close to the site
  const away = smooth(160, 320, Math.hypot(x * 0.8, (z + 10) * 1.1));
  h += away * smooth(50, 120, d) * 5 * noise(x * 0.012, z * 0.012);
  // the development sits on a level platform: flatten the whole site footprint (incl. the car park
  // behind the buildings) with a soft 70 m embankment into the hillside
  const sx = Math.max(Math.abs(x) - 96, 0), sz = Math.max(-z - 72, 0);
  const siteMask = 1 - smooth(0, 70, Math.hypot(sx, sz));
  if (d > 48) h = THREE.MathUtils.lerp(h, PLATEAU, siteMask);
  return h;
}

/* ------------------------------ Terrain ------------------------------ */
export function buildTerrain(lowEnd: boolean) {
  const N = lowEnd ? 160 : 280;
  const S = WORLD;
  const a = 0.25;
  const map = (u: number) => S * (a * u + (1 - a) * u * u * u);
  const pos: number[] = [];
  const col: number[] = [];
  const sandW: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const sand = new THREE.Color('#e9d3ae');
  const wet = new THREE.Color('#c9b08a');
  const scrub = new THREE.Color('#9c9a66');
  const olive = new THREE.Color('#6b7848');
  const hill = new THREE.Color('#566640');
  const rock = new THREE.Color('#a08a6c');
  const site = new THREE.Color('#8f9563');
  for (let j = 0; j <= N; j++) {
    const z = map((j / N) * 2 - 1);
    for (let i = 0; i <= N; i++) {
      const x = map((i / N) * 2 - 1);
      const y = heightAt(x, z);
      pos.push(x, y, z);
      const d = coastZ(x) - z;
      if (d < 2) c.copy(wet);
      else if (d < 46) c.copy(sand).lerp(wet, Math.max(0, 1 - d / 6));
      else {
        const n = 0.5 + 0.5 * noise(x * 0.006, z * 0.006);
        c.copy(scrub).lerp(olive, 0.35 + n * 0.6);
        c.lerp(hill, smooth(300, 1500, d));
        c.lerp(rock, smooth(140, 260, y) * 0.5);
      }
      const inSite = 1 - smooth(70, 110, Math.max(Math.abs(x) * 0.9, Math.abs(z + 2) * 1.35));
      if (d > 46) c.lerp(site, inSite);
      c.lerp(rock, smooth(60, 200, y) * 0.35 * (0.5 + 0.5 * noise(x * 0.01, z * 0.01)));
      col.push(c.r, c.g, c.b);
      sandW.push(1 - smooth(40, 56, d));
    }
  }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const p = j * (N + 1) + i;
      idx.push(p, p + N + 1, p + 1, p + 1, p + N + 1, p + N + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSand', new THREE.Float32BufferAttribute(sandW, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

/* ------------------------------- Lighting ------------------------------- */
export interface LightPreset {
  sunDir: THREE.Vector3;
  sun: THREE.Color;
  sunI: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiI: number;
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  fog: THREE.Color;
  deep: THREE.Color;
  shallow: THREE.Color;
  exposure: number;
  glow: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
}
const P = (o: { [k: string]: unknown }) => o as unknown as LightPreset;
export const PRESETS: Record<'day' | 'sunset', LightPreset> = {
  day: P({
    sunDir: new THREE.Vector3(0.38, 0.86, 0.34).normalize(),
    sun: new THREE.Color('#fff4e4'),
    sunI: 2.7,
    hemiSky: new THREE.Color('#d7e9fb'),
    hemiGround: new THREE.Color('#bba383'),
    hemiI: 1.15,
    skyTop: new THREE.Color('#9db7c6'),
    skyHorizon: new THREE.Color('#eee6d8'),
    fog: new THREE.Color('#dfe0d8'),
    deep: new THREE.Color('#0e4a68'),
    shallow: new THREE.Color('#2ba6b3'),
    exposure: 0.92,
    glow: 0.18,
    turbidity: 2.6,
    rayleigh: 1.1,
    mie: 0.004,
    mieG: 0.8,
  }),
  sunset: P({
    sunDir: new THREE.Vector3(-0.8, 0.13, 0.58).normalize(),
    sun: new THREE.Color('#ffc59a'),
    sunI: 2.7,
    hemiSky: new THREE.Color('#d4cdd2'),
    hemiGround: new THREE.Color('#7d6a58'),
    hemiI: 1.35,
    skyTop: new THREE.Color('#1d2c38'),
    skyHorizon: new THREE.Color('#e2ae8a'),
    fog: new THREE.Color('#c99f86'),
    deep: new THREE.Color('#123b5c'),
    shallow: new THREE.Color('#1f7488'),
    exposure: 1.0,
    glow: 0.85,
    turbidity: 4.5,
    rayleigh: 2.2,
    mie: 0.0035,
    mieG: 0.8,
  }),
};

export function lerpPreset(out: LightPreset, a: LightPreset, b: LightPreset, t: number) {
  out.sunDir.copy(a.sunDir).lerp(b.sunDir, t).normalize();
  for (const k of ['sun', 'hemiSky', 'hemiGround', 'skyTop', 'skyHorizon', 'fog', 'deep', 'shallow'] as const)
    out[k].copy(a[k]).lerp(b[k], t);
  out.sunI = a.sunI + (b.sunI - a.sunI) * t;
  out.hemiI = a.hemiI + (b.hemiI - a.hemiI) * t;
  out.exposure = a.exposure + (b.exposure - a.exposure) * t;
  out.glow = a.glow + (b.glow - a.glow) * t;
  out.turbidity = a.turbidity + (b.turbidity - a.turbidity) * t;
  out.rayleigh = a.rayleigh + (b.rayleigh - a.rayleigh) * t;
  out.mie = a.mie + (b.mie - a.mie) * t;
  out.mieG = a.mieG + (b.mieG - a.mieG) * t;
  return out;
}
export const clonePreset = (p: LightPreset): LightPreset =>
  P({
    ...p,
    sunDir: p.sunDir.clone(),
    sun: p.sun.clone(),
    hemiSky: p.hemiSky.clone(),
    hemiGround: p.hemiGround.clone(),
    skyTop: p.skyTop.clone(),
    skyHorizon: p.skyHorizon.clone(),
    fog: p.fog.clone(),
    deep: p.deep.clone(),
    shallow: p.shallow.clone(),
  });

/* ------------------------------ Art-directed sky ------------------------------ */
// A controllable sky: zenith/horizon gradient, warm haze band at the horizon, a small soft sun
// (kept dim enough that it never blinds the frame) and slow high cloud.
export const skyUniforms = {
  uTop: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3() },
  uSun: { value: new THREE.Color() },
  uGlow: { value: 0.5 },
  uTime: { value: 0 },
  uCloud: { value: 0.5 },
  uDisc: { value: 1 },
};

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
        vec4 p = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(position, 1.0)).xyz, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSun;
      uniform float uGlow; uniform float uTime; uniform float uCloud; uniform float uDisc;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uTop, pow(h, 0.48));
        // warm haze band hugging the horizon
        col = mix(col, uHorizon * 1.04, exp(-h * 18.0) * 0.55);
        float s = max(dot(d, uSunDir), 0.0);
        // soft halo + small disc, deliberately restrained so the sun never dominates the frame
        col += uSun * (pow(s, 10.0) * 0.12 * uGlow + pow(s, 120.0) * 0.16 * uGlow);
        col += uSun * smoothstep(0.99965, 0.9999, s) * 0.55 * uDisc;
        // high, thin cloud drifting slowly, lit by the sun
        if (d.y > 0.0) {
          vec2 cp = d.xz / (d.y + 0.12) * 1.6 + vec2(uTime * 0.004, uTime * 0.0015);
          float c = smoothstep(0.52, 0.82, fbm(cp)) * smoothstep(0.0, 0.18, d.y) * uCloud;
          vec3 cc = mix(uHorizon * 1.05, vec3(1.0, 0.98, 0.95), 0.5) + uSun * pow(s, 4.0) * 0.35;
          col = mix(col, cc, c * 0.55);
        }
        col = mix(col, uHorizon * 0.95, smoothstep(0.0, -0.06, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}

/* ------------------------------- Sea ------------------------------- */
// shared animated uniforms (pool shader, sea, wind)
export const waterUniforms = {
  uTime: { value: 0 },
  uDeep: { value: new THREE.Color() },
  uShallow: { value: new THREE.Color() },
  uSky: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3() },
  uSun: { value: new THREE.Color() },
};

/** PBR sea: real normal map sampled twice at different scales/speeds, environment reflections
    from the physical sky, GGX sun glints, shallow-water tint and animated shoreline foam. */
export function makeSea(normal: THREE.Texture) {
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  const m = new THREE.MeshStandardMaterial({ color: '#0d3550', roughness: 0.06, metalness: 0, envMapIntensity: 1.0 });
  const u = { uNor: { value: normal } };
  m.customProgramCacheKey = () => 'sea';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u, waterUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeaW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSeaW;
        uniform sampler2D uNor; uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow;
        float seaCoast(float x) { float ax = abs(x); float t = clamp((ax - 430.0) / 720.0, 0.0, 1.0); return 150.0 + 26.0 * sin(x * 0.0021 + 0.4) + 10.0 * sin(x * 0.0063 + 1.3) + 4.0 * sin(x * 0.017) + t * t * (3.0 - 2.0 * t) * 820.0; }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float seaOff = vSeaW.z - seaCoast(vSeaW.x);
        float seaShallow = 1.0 - smoothstep(0.0, 110.0, seaOff);
        diffuseColor.rgb = mix(uDeep, uShallow, seaShallow * 0.9);
        float foam = (1.0 - smoothstep(0.0, 9.0, seaOff)) * (0.55 + 0.45 * sin(seaOff * 0.8 - uTime * 1.3 + sin(vSeaW.x * 0.04) * 2.0));
        foam = clamp(foam, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.9, 0.86), foam * 0.85);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, foam);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float dist = length(cameraPosition - vSeaW);
          vec2 p = vSeaW.xz;
          vec3 n1 = texture2D(uNor, p / 46.0 + vec2(uTime * 0.012, uTime * 0.007)).xyz * 2.0 - 1.0;
          vec3 n2 = texture2D(uNor, p / 15.0 - vec2(uTime * 0.008, uTime * 0.018)).xyz * 2.0 - 1.0;
          vec3 n3 = texture2D(uNor, p / 230.0 + vec2(uTime * 0.004, -uTime * 0.002)).xyz * 2.0 - 1.0;
          vec3 tn = normalize(vec3(n1.xy + n2.xy * 0.7 + n3.xy * 0.8, n1.z * n2.z * n3.z));
          float k = mix(0.55, 0.12, smoothstep(80.0, 3500.0, dist));
          vec3 wN = normalize(vec3(tn.x * k, 1.0, -tn.y * k));
          normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
        }`,
      );
  };
  return m;
}

export function makePoolMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: waterUniforms.uTime, uSunDir: waterUniforms.uSunDir, uSun: waterUniforms.uSun, uSky: waterUniforms.uSky },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vWorld;
      void main() { vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSun; uniform vec3 uSky;
      varying vec2 vUv; varying vec3 vWorld;
      void main() {
        vec2 p = vWorld.xz * 0.9;
        float c = 0.0;
        c += sin(p.x * 1.7 + sin(p.y * 1.3 + uTime * 0.9) * 1.6 + uTime * 0.7);
        c += sin(p.y * 2.1 + sin(p.x * 1.1 - uTime * 0.8) * 1.4 - uTime * 0.6);
        c = pow(abs(c) * 0.5, 6.0);
        vec3 col = mix(vec3(0.24, 0.68, 0.74), vec3(0.12, 0.47, 0.6), smoothstep(0.0, 0.5, abs(vUv.y - 0.5)));
        col += c * 0.35;
        vec3 v = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(v.y, 0.0), 3.0);
        col = mix(col, uSky, fres * 0.6);
        col += uSun * pow(max(dot(reflect(-v, vec3(0.0, 1.0, 0.0)), uSunDir), 0.0), 120.0) * 1.5;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
