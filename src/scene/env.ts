import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/*  World layout. 1 unit = 1 metre. Sea is +Z (south), inland is -Z.   */
/* ------------------------------------------------------------------ */
export const PLATEAU = 6;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function coastZ(x: number) {
  return 150 + 38 * Math.sin(x * 0.0016 + 0.4) + 16 * Math.sin(x * 0.0047 + 1.3) + 5 * Math.sin(x * 0.013);
}

// cheap smooth value-ish noise in ~[-1, 1]
function noise(x: number, z: number) {
  return (
    0.55 * Math.sin(x * 1.13 + Math.sin(z * 0.71) * 1.7) * Math.cos(z * 0.93 + Math.sin(x * 0.57) * 1.3) +
    0.3 * Math.sin(x * 2.31 - z * 1.77 + 1.1) +
    0.15 * Math.sin(x * 2.9 + Math.cos(z * 2.3) * 1.5)
  );
}

export const AIRPORT = { x0: 2350, x1: 4350, z0: -700, z1: -220, y: 18 };
export const GOLF = { x: 560, z: -640 };

export function heightAt(x: number, z: number) {
  const d = coastZ(x) - z; // > 0 on land
  if (d < 0) return Math.max(-22, d * 0.14) - 0.4;
  let h = smooth(0, 48, d) * PLATEAU;
  // rolling hills inland
  const hills = smooth(260, 2400, d);
  h += hills * (95 + 70 * noise(x * 0.0011, z * 0.0011) + 25 * noise(x * 0.004, z * 0.004));
  // gentle undulation away from the site
  const away = smooth(160, 320, Math.hypot(x * 0.8, (z + 10) * 1.1));
  h += away * smooth(50, 120, d) * 6 * noise(x * 0.012, z * 0.012);
  // flatten the airport and the golf course a bit
  const ax = smooth(AIRPORT.x0 - 400, AIRPORT.x0, x) * (1 - smooth(AIRPORT.x1, AIRPORT.x1 + 400, x));
  const az = smooth(AIRPORT.z0 - 400, AIRPORT.z0, z) * (1 - smooth(AIRPORT.z1, AIRPORT.z1 + 300, z));
  h = THREE.MathUtils.lerp(h, AIRPORT.y, ax * az);
  const g = 1 - smooth(250, 520, Math.hypot(x - GOLF.x, (z - GOLF.z) * 1.3));
  h = THREE.MathUtils.lerp(h, 22 + 10 * noise(x * 0.004, z * 0.004), g * 0.85);
  return h;
}

function golfMask(x: number, z: number) {
  // a few fairway capsules
  const fair = [
    [GOLF.x - 260, GOLF.z + 60, GOLF.x + 40, GOLF.z - 40],
    [GOLF.x + 60, GOLF.z - 80, GOLF.x + 300, GOLF.z + 70],
    [GOLF.x - 200, GOLF.z - 170, GOLF.x + 160, GOLF.z - 250],
    [GOLF.x + 230, GOLF.z + 160, GOLF.x - 120, GOLF.z + 220],
  ];
  let m = 0;
  for (const [ax, az, bx, bz] of fair) {
    const px = x - ax, pz = z - az, vx = bx - ax, vz = bz - az;
    const t = Math.max(0, Math.min(1, (px * vx + pz * vz) / (vx * vx + vz * vz)));
    const dd = Math.hypot(px - vx * t, pz - vz * t);
    m = Math.max(m, 1 - smooth(26, 42, dd));
  }
  return m;
}

/* ------------------------------ Terrain ------------------------------ */
export function buildTerrain(lowEnd: boolean) {
  const N = lowEnd ? 150 : 210;
  const S = 7000;
  const a = 0.1;
  const map = (u: number) => S * (a * u + (1 - a) * u * u * u);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const sand = new THREE.Color('#e9d3ae');
  const wet = new THREE.Color('#c9b08a');
  const scrub = new THREE.Color('#bdb184');
  const olive = new THREE.Color('#87905a');
  const hill = new THREE.Color('#6f7a4d');
  const rock = new THREE.Color('#a08a6c');
  const site = new THREE.Color('#e7dcc8');
  const green = new THREE.Color('#86a24f');
  const tarmac = new THREE.Color('#b9b2a2');
  for (let j = 0; j <= N; j++) {
    const z = map((j / N) * 2 - 1);
    for (let i = 0; i <= N; i++) {
      const x = map((i / N) * 2 - 1) + 700; // shift east so the airport sits on the mesh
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
      const g = golfMask(x, z);
      if (g > 0) c.lerp(green, g);
      const ax = x > AIRPORT.x0 && x < AIRPORT.x1 && z > AIRPORT.z0 && z < AIRPORT.z1 ? 0.55 : 0;
      if (ax) c.lerp(tarmac, ax);
      col.push(c.r, c.g, c.b);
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
    skyTop: new THREE.Color('#3f7fc9'),
    skyHorizon: new THREE.Color('#d4e5ee'),
    fog: new THREE.Color('#d2e2ea'),
    deep: new THREE.Color('#0e4a68'),
    shallow: new THREE.Color('#2ba6b3'),
    exposure: 0.92,
    glow: 0.18,
  }),
  sunset: P({
    sunDir: new THREE.Vector3(-0.8, 0.13, 0.58).normalize(),
    sun: new THREE.Color('#ffb47e'),
    sunI: 3.1,
    hemiSky: new THREE.Color('#d0c2b9'),
    hemiGround: new THREE.Color('#6b5848'),
    hemiI: 0.85,
    skyTop: new THREE.Color('#41639a'),
    skyHorizon: new THREE.Color('#f8b98a'),
    fog: new THREE.Color('#d9b9a5'),
    deep: new THREE.Color('#123b5c'),
    shallow: new THREE.Color('#1f7488'),
    exposure: 1.0,
    glow: 0.85,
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

/* --------------------------------- Sky --------------------------------- */
export const skyUniforms = {
  uTop: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3() },
  uSun: { value: new THREE.Color() },
  uGlow: { value: 0.5 },
};

export function makeSkyMaterial() {
  return new THREE.ShaderMaterial({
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
      uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSun; uniform float uGlow;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
        float s = max(dot(d, uSunDir), 0.0);
        col += uSun * (pow(s, 6.0) * 0.35 * uGlow + pow(s, 60.0) * 0.5 * uGlow);
        col += uSun * smoothstep(0.9993, 0.9997, s) * 2.0;
        col = mix(col, uHorizon * 0.96, smoothstep(0.0, -0.08, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/* -------------------------------- Water -------------------------------- */
export const waterUniforms = {
  uTime: { value: 0 },
  uDeep: { value: new THREE.Color() },
  uShallow: { value: new THREE.Color() },
  uSky: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3() },
  uSun: { value: new THREE.Color() },
};

export function makeWaterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...waterUniforms },
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky;
      uniform vec3 uSunDir; uniform vec3 uSun;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      float coastZ(float x) {
        return 150.0 + 38.0 * sin(x * 0.0016 + 0.4) + 16.0 * sin(x * 0.0047 + 1.3) + 5.0 * sin(x * 0.013);
      }
      vec2 wave(vec2 p, vec2 dir, float freq, float amp, float speed) {
        float ph = dot(p, dir) * freq + uTime * speed;
        return dir * cos(ph) * amp * freq;
      }
      void main() {
        vec2 p = vWorld.xz;
        float dist = length(cameraPosition - vWorld);
        float detail = 1.0 - smoothstep(150.0, 2500.0, dist);
        vec2 g = vec2(0.0);
        g += wave(p, normalize(vec2(0.3, 1.0)), 0.045, 0.9, 1.1);
        g += wave(p, normalize(vec2(-0.7, 0.8)), 0.11, 0.35, 1.7);
        g += wave(p, normalize(vec2(0.9, 0.4)), 0.23, 0.14, 2.3) * detail;
        g += wave(p, normalize(vec2(-0.2, -1.0)), 0.6, 0.05, 3.1) * detail;
        g += wave(p, normalize(vec2(0.6, -0.5)), 1.3, 0.025, 4.0) * detail;
        vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 v = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
        float off = vWorld.z - coastZ(vWorld.x);
        float shallow = 1.0 - smoothstep(0.0, 90.0, off);
        vec3 base = mix(uDeep, uShallow, shallow * 0.85);
        vec3 col = mix(base, uSky, fres * 0.7);
        vec3 r = reflect(-v, n);
        float sp = pow(max(dot(r, uSunDir), 0.0), 220.0) * 3.0 + pow(max(dot(r, uSunDir), 0.0), 18.0) * 0.18;
        col += uSun * sp;
        // shoreline foam
        float foam = (1.0 - smoothstep(0.0, 7.0, off)) * (0.55 + 0.45 * sin(off * 0.9 - uTime * 1.6 + sin(vWorld.x * 0.05)));
        col = mix(col, vec3(0.97, 0.95, 0.9), clamp(foam, 0.0, 1.0) * 0.8);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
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
