/* The tour inside the master scene itself. blender/export_scene.py exports blender/out/master.blend (the scene the
   Cycles stills are rendered from) with its Cycles light baked in: the buildings, site, walls and parts as their own
   geometry over baked atlases (colour, light, and gloss + emission), the terrain and sea as Cycles renders from
   straight above, every tree, plant, lounger, parasol and car as its own decimated mesh lit by Cycles at its own
   place, and the sky as a Cycles panorama. Nothing is lit here: each pixel is what Cycles computed, put through
   Blender's own view transform (AgX and its look, sampled by Blender into agx-lut.png). Only glass and water are
   drawn live (they reflect the baked sky).
   The camera flies the tour path (blender/master/tour.py) and the page's scroll is the playhead: GSAP ScrollTrigger
   scrubs it, each chapter holds on its view while its text is read, the flights straddle the section boundaries.
   The pointer turns the camera a little. Pins, labels and the 40 apartment outlines are projected with the live
   camera; viewpoints, the show apartment's rooms and some pins open full Cycles stills over the scene. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { AppHooks, WorldApi } from '../main';
import { UNITS, STATUS_LABEL, fmtPrice } from '../data/units';
import WORLD from '../../blender/data/world.json';
import STILLS from '../data/stills.json';
import TOUR_JSON from '../../blender/data/tour.json';

gsap.registerPlugin(ScrollTrigger);

type V = number[];
type Cam = { p: V; t: V; fov: number; off: V };
type Tour = { fov: number; count: number; chapters: { name: string; hold: [number, number] }[]; frames: number[][] };
type Win = { name: string; file: string; file2k?: string; x0: number; x1: number; z0: number; z1: number };
type Manifest = {
  version?: string;
  lut: { file: string; n: number; lo: number; hi: number };
  static?: Record<string, { glb: string; albedo: string; albedo2k?: string; albedo_srgb?: boolean; light: string; light2k?: string; extra: string; extra2k?: string; glass?: string; detail?: string[] }>;
  // the PBR finishes drawn from their photos: the photo, its projection (a Mapping node into a BOX image) and saturation
  details?: Record<string, { set: string; sat: number; blend: number; scale: V; rot: V; loc: V }>;
  detail_sets?: Record<string, { file: string; file1k?: string }>;
  pool?: { glb: string };
  terrain?: { glb: string; windows: Win[]; sea?: string; bounds?: [number, number, number, number]; sunvis?: { file: string; x0: number; x1: number; z0: number; z1: number } };
  plants?: { name: string; glb: string; start: number; count: number; tris?: number; textured: boolean; albedo?: string; albedo1k?: string; albedo_srgb?: boolean; hi?: { glb: string; tris: number } }[];
  instances?: { file: string; stride: number; count: number };
  probes?: { file: string; per: number; width: number; height: number };
  sky?: { file: string; file2k?: string; u0?: number; sun_uv: [number, number] };
  sun?: { dir: V; strength?: number; angle?: number; color?: V };
  film_exposure?: number;
};
const TOUR = TOUR_JSON as unknown as Tour;
const SV = (STILLS as unknown as { views: Record<string, Cam> }).views;
const WUNITS = WORLD.units as unknown as { id: string; building: string; box: number[]; facade: V; normal: V }[];
const WBLD = WORLD.buildings as unknown as { id: string; center: V; size: V; rotY: number }[];
const ROOMS = WORLD.rooms as unknown as { id: string; label: string; hotspot: V }[];
const PINS = WORLD.hotspots as unknown as { id: string; title: string; subtitle: string; kind: 'building' | 'amenity' | 'parking'; pos: V }[];
const MARKS = WORLD.landmarks as unknown as { id: string; title: string; time: string; pos: V; home?: boolean }[];
// status in line form, not hue (styles.css #stage .units): available frosted white, reserved a dashed outline, sold ink
const STATUS_COLOR: Record<string, string> = { available: '#ffffff', reserved: '#ffffff', sold: '#111518', muted: '#ffffff' };
const STATIONS = ['south', 'east', 'north', 'west'];
const PIN_CHAPTERS = ['pool', 'gardens', 'gym', 'parking', 'garage', 'beach', 'homes'];

const sub = (a: V, b: V) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** a camera as Blender renders it: (u, v) are fractions of the 16:9 picture (v down), z the depth */
const projector = (s: Cam) => {
  const f = norm(sub(s.t, s.p)), r = norm(cross(f, [0, 1, 0])), up = cross(r, f);
  const tv = Math.tan((s.fov * Math.PI) / 360), th = (tv * 16) / 9;
  return (X: V) => {
    const d = sub(X, s.p), z = dot(d, f);
    return { u: (dot(d, r) / (z * th) + 1) / 2 + s.off[0], v: (1 - dot(d, up) / (z * tv)) / 2 + s.off[1], z };
  };
};
const hull = (pts: [number, number][]) => {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], hi: [number, number][] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
};
/** does the segment from a to b pass through one of the buildings (oriented boxes), other than `skip`? */
const occluded = (a: V, b: V, skip: string) => {
  for (const bd of WBLD) {
    if (bd.id === skip) continue;
    const c = Math.cos(-bd.rotY), s = Math.sin(-bd.rotY);
    const loc = (P: V) => { const d = sub(P, bd.center); return [d[0] * c + d[2] * s, d[1], -d[0] * s + d[2] * c]; };
    const A = loc(a), B = loc(b), D = sub(B, A);
    let t0 = 0, t1 = 1, hit = true;
    for (let i = 0; i < 3 && hit; i++) {
      const h = bd.size[i] / 2;
      if (Math.abs(D[i]) < 1e-9) { if (A[i] < -h || A[i] > h) hit = false; continue; }
      let ta = (-h - A[i]) / D[i], tb = (h - A[i]) / D[i]; if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) hit = false;
    }
    if (hit) return true;
  }
  return false;
};

/* ------------------------------------------------------------------------------------------ shaders -- */
// Light maps hold y = (L / (1 + L)) ^ (1 / 2.2); colour maps are sRGB (the GPU decodes them; ALB_SRGB), older
// exports c ^ (1 / 2.2). The LUT is Blender's view transform on a grid in log2 of linear light: 65 slices side by
// side (blue), red across a slice, green down.
const COMMON = /* glsl */ `
uniform sampler2D uLut;
uniform vec3 uLutP;
uniform sampler2D uSky;
uniform float uSkyU0;
vec3 dec(vec3 y) { vec3 p = pow(clamp(y, 0.0, 1.0), vec3(2.2)); return p / max(vec3(1.0) - p, vec3(1e-3)); }
vec3 lutSlice(vec2 rg, float b) {
  float n = uLutP.x;
  return texture2D(uLut, vec2((b * n + rg.x + 0.5) / (n * n), (rg.y + 0.5) / n)).rgb;
}
vec3 toDisplay(vec3 c) {
  float n = uLutP.x;
  vec3 t = clamp((log2(max(c, vec3(1e-9))) - uLutP.y) / (uLutP.z - uLutP.y), 0.0, 1.0) * (n - 1.0);
  float b0 = floor(t.b);
  vec3 d = mix(lutSlice(t.rg, b0), lutSlice(t.rg, min(b0 + 1.0, n - 1.0)), t.b - b0);
  // dither below one 8-bit step (the sky's gradients)
  float r = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  return d + (r - 0.5) / 255.0;
}
vec3 skyL(vec3 dir) {
  vec3 d = normalize(dir);
  float u = fract(uSkyU0 + atan(d.x, -d.z) / 6.2831853);
  float v = acos(clamp(d.y, -1.0, 1.0)) / 3.14159265;
  return dec(textureLod(uSky, vec2(u, v), 0.0).rgb);
}
`;
const VS_WORLD = /* glsl */ `
varying vec3 vP; varying vec3 vN;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const VS_STATIC = /* glsl */ `
varying vec2 vUv; varying vec3 vP;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
// DETAIL: a PBR finish. Its bake holds what the material does to the photo (tint, slow variation); the photo itself is
// drawn here at its full size, projected as Cycles projects it (kernel/svm/image.h, svm_node_tex_image_box): object
// coordinates (the textured objects' object space is Blender's world) through the Mapping node, three planar
// projections weighted by the shading normal, which Cycles turns towards the viewer on back faces. Then Blender's
// Hue/Saturation at its saturation only (hue and value kept).
const FS_STATIC = /* glsl */ `${COMMON}
uniform sampler2D uAlb; uniform sampler2D uLight; uniform sampler2D uExtra;
varying vec2 vUv; varying vec3 vP;
#ifdef DETAIL
uniform sampler2D uPhoto; uniform float uSat; uniform float uBlend; uniform vec3 uMapS; uniform mat3 uMapR; uniform vec3 uMapL;
// Blender's v runs up the image, the texture's rows run down it
vec3 photo(vec2 uv) { return texture2D(uPhoto, vec2(uv.x, 1.0 - uv.y)).rgb; }
vec3 boxPhoto(vec3 co, vec3 sN) {
  vec3 N = abs(sN); N /= (N.x + N.y + N.z);
  float b = uBlend, lim = 0.5 * (1.0 + b);
  vec3 w = vec3(0.0);
  if (N.x > lim * (N.x + N.y) && N.x > lim * (N.x + N.z)) w.x = 1.0;
  else if (N.y > lim * (N.x + N.y) && N.y > lim * (N.y + N.z)) w.y = 1.0;
  else if (N.z > lim * (N.x + N.z) && N.z > lim * (N.y + N.z)) w.z = 1.0;
  else if (b > 0.0) {
    if (N.z < (1.0 - lim) * (N.y + N.x)) { w.x = clamp((N.x / (N.x + N.y) - 0.5 * (1.0 - b)) / b, 0.0, 1.0); w.y = 1.0 - w.x; }
    else if (N.x < (1.0 - lim) * (N.y + N.z)) { w.y = clamp((N.y / (N.y + N.z) - 0.5 * (1.0 - b)) / b, 0.0, 1.0); w.z = 1.0 - w.y; }
    else if (N.y < (1.0 - lim) * (N.x + N.z)) { w.x = clamp((N.x / (N.x + N.z) - 0.5 * (1.0 - b)) / b, 0.0, 1.0); w.z = 1.0 - w.x; }
    else w = ((2.0 - lim) * N + (lim - 1.0)) / (2.0 * lim - 1.0);
  } else w.x = 1.0;
  // every projection is sampled (outside any branch: the mip level needs the uv's screen derivatives)
  vec3 cx = photo(vec2(sN.x < 0.0 ? 1.0 - co.y : co.y, co.z));
  vec3 cy = photo(vec2(sN.y > 0.0 ? 1.0 - co.x : co.x, co.z));
  vec3 cz = photo(vec2(sN.z > 0.0 ? 1.0 - co.y : co.y, co.x));
  return w.x * cx + w.y * cy + w.z * cz;
}
#endif
void main() {
#ifdef ALB_SRGB
  vec3 a = texture2D(uAlb, vUv).rgb;
#else
  vec3 a = pow(texture2D(uAlb, vUv).rgb, vec3(2.2));
#endif
#ifdef DETAIL
  vec3 Ng = normalize(cross(dFdx(vP), dFdy(vP)));
  if (dot(Ng, cameraPosition - vP) < 0.0) Ng = -Ng;
  vec3 co = uMapR * (vec3(vP.x, -vP.z, vP.y) * uMapS) + uMapL;      // three.js -> Blender (z up)
  vec3 d = boxPhoto(co, vec3(Ng.x, -Ng.z, Ng.y));
  float v = max(d.r, max(d.g, d.b)), s = v > 0.0 ? (v - min(d.r, min(d.g, d.b))) / v : 0.0;
  a *= s > 0.0 ? mix(vec3(v), d, min(s * uSat, 1.0) / s) : d;
#endif
  vec3 r = a * dec(texture2D(uLight, vUv).rgb) + dec(texture2D(uExtra, vUv).rgb);
  gl_FragColor = vec4(toDisplay(r), 1.0);
}`;
// the aerial renders: the finest window that covers the point, blended at the windows' edges
const GROUND = /* glsl */ `
uniform sampler2D uW0; uniform sampler2D uW1; uniform sampler2D uW2;
uniform vec4 uR0; uniform vec4 uR1; uniform vec4 uR2;
float edgeW(vec2 uv) { vec2 e = min(uv, 1.0 - uv); return smoothstep(0.0, 0.025, min(e.x, e.y)); }
vec3 ground(vec2 xz) {
  vec2 u0 = (xz - uR0.xy) * uR0.zw, u1 = (xz - uR1.xy) * uR1.zw, u2 = (xz - uR2.xy) * uR2.zw;
  vec3 c = dec(texture2D(uW0, u0).rgb);
  c = mix(c, dec(texture2D(uW1, u1).rgb), edgeW(u1));
  c = mix(c, dec(texture2D(uW2, u2).rgb), edgeW(u2));
  return c;
}`;
const FS_TERRAIN = /* glsl */ `${COMMON}${GROUND}
varying vec3 vP; varying vec3 vN;
void main() { gl_FragColor = vec4(toDisplay(ground(vP.xz)), 1.0); }`;
// the sea: its colour seen from above (the aerial render), giving way to the sky's reflection towards the horizon
// plus the sun's glint: the master sea is glossy water (roughness 0.05, IOR 1.333) on wave and noise bumps; one GGX
// lobe stands for both, its width the waves' slopes
const FS_SEA = /* glsl */ `${COMMON}${GROUND}
uniform vec3 uSunDir; uniform vec3 uSunE; uniform sampler2D uVis; uniform vec4 uRV;
uniform sampler2D uH; uniform vec4 uHR; uniform float uHOn;
varying vec3 vP; varying vec3 vN;
// the terrain's height (rendered from above at load); below the sea where there is none
float hAt(vec2 xz) {
  vec2 u = vec2((xz.x - uHR.x) * uHR.z, (uHR.y - xz.y) * uHR.w);
  if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) return -1.0;
  return textureLod(uH, u, 0.0).r;
}
// what the water reflects: the hills where the reflected ray meets them (their colour from the aerial render), else
// the sky. The ray is marched over the heightfield in growing steps, then the hit is refined by bisection
float gHit = 0.0;
vec3 reflL(vec3 P, vec3 r) {
  if (uHOn > 0.5) {
    float t = 2.0, t0 = 0.0;
    for (int i = 0; i < MARCH; i++) {
      vec3 q = P + r * t;
      if (q.y > 360.0) break;
      if (hAt(q.xz) > q.y) {
        float a = t0, b = t;
        for (int j = 0; j < 5; j++) { float m = 0.5 * (a + b); vec3 qm = P + r * m; if (hAt(qm.xz) > qm.y) b = m; else a = m; }
        gHit = 1.0;
        return ground((P + r * b).xz);
      }
      t0 = t; t *= MARCH_GROW;
    }
  }
  return skyL(r);
}
void main() {
  vec3 V = normalize(vP - cameraPosition);
  float F = 0.02 + 0.98 * pow(1.0 - clamp(-V.y, 0.0, 1.0), 5.0);
  vec3 c = mix(ground(vP.xz), reflL(vP, reflect(V, vec3(0.0, 1.0, 0.0))), F);
  vec3 Vo = -V, L = uSunDir, H = normalize(L + Vo);
  float a2 = 0.0049, nh = max(H.y, 0.0), nv = max(Vo.y, 1e-3), nl = max(L.y, 0.0), vh = max(dot(Vo, H), 0.0);
  float D = a2 / (3.14159265 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  float G = (2.0 * nv / (nv + sqrt(a2 + (1.0 - a2) * nv * nv))) * (2.0 * nl / (nl + sqrt(a2 + (1.0 - a2) * nl * nl)));
  float Fs = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
  vec2 vu = (vP.xz - uRV.xy) * uRV.zw;      // the sun's visibility on the sea (the hills' shadows); 1 off the map
  float vis = (vu.x < 0.0 || vu.y < 0.0 || vu.x > 1.0 || vu.y > 1.0) ? 1.0 : texture2D(uVis, vu).r;
  c += uSunE * D * G * Fs / (4.0 * nv) * vis * (1.0 - gHit);   // no glint where a hill stands in the reflection
  gl_FragColor = vec4(toDisplay(c), 1.0);
}`;
const FS_GLASS = /* glsl */ `${COMMON}
uniform float uF0; uniform vec3 uTint; uniform float uBase;
varying vec3 vP; varying vec3 vN;
void main() {
  vec3 V = normalize(vP - cameraPosition); vec3 N = normalize(vN);
  if (dot(N, V) > 0.0) N = -N;
  float F = uF0 + (1.0 - uF0) * pow(1.0 - clamp(-dot(V, N), 0.0, 1.0), 5.0);
  vec3 c = skyL(reflect(V, N)) * F + uTint * (1.0 - F);
  gl_FragColor = vec4(toDisplay(c), clamp(F + uBase, 0.0, 0.96));
}`;
const FS_SKY = /* glsl */ `${COMMON}
varying vec3 vP; varying vec3 vN;
void main() { gl_FragColor = vec4(toDisplay(skyL(vP - cameraPosition)), 1.0); }`;
const VS_PLANT = /* glsl */ `
attribute vec3 _pattern; attribute float _probe; attribute float aIid; attribute vec3 aTint;
#ifdef PROCEDURAL
attribute vec3 _albedo;
#endif
#ifdef TWO_SIDED
attribute vec3 _pattern2; varying vec3 vLight2; varying float vFlip;
#endif
uniform sampler2D uProbes; uniform float uPer; uniform float uPW;
varying vec3 vLight; varying vec3 vTint; varying vec2 vUv; varying vec3 vAlb;
vec3 decL(vec3 y) { vec3 p = pow(clamp(y, 0.0, 1.0), vec3(2.2)); return p / max(vec3(1.0) - p, vec3(1e-3)); }
void main() {
  int idx = int(aIid * uPer + _probe + 0.5), w = int(uPW);
  vec3 probe = decL(texelFetch(uProbes, ivec2(idx - (idx / w) * w, idx / w), 0).rgb);
  vLight = _pattern * probe;
#ifdef TWO_SIDED
  vLight2 = _pattern2 * probe;
  vFlip = determinant(mat3(instanceMatrix)) < 0.0 ? 1.0 : 0.0;   // a mirrored copy turns its leaves over
#endif
  vTint = aTint;
#ifdef PROCEDURAL
  vAlb = _albedo; vUv = vec2(0.0);
#else
  vAlb = vec3(1.0); vUv = uv;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const FS_PLANT = /* glsl */ `${COMMON}
uniform sampler2D uAlb;
varying vec3 vLight; varying vec3 vTint; varying vec2 vUv; varying vec3 vAlb;
#ifdef TWO_SIDED
varying vec3 vLight2; varying float vFlip;
#endif
void main() {
#ifdef PROCEDURAL
  vec3 a = vAlb;
#elif defined(ALB_SRGB)
  vec3 a = texture2D(uAlb, vUv).rgb;
#else
  vec3 a = pow(texture2D(uAlb, vUv).rgb, vec3(2.2));
#endif
#ifdef TWO_SIDED
  // a leaf seen from behind shows the light on that side, as Cycles shades it
  vec3 L = gl_FrontFacing == (vFlip < 0.5) ? vLight : vLight2;
#else
  vec3 L = vLight;
#endif
  gl_FragColor = vec4(toDisplay(a * vTint * L), 1.0);
}`;

export async function startWorld(hooks: AppHooks): Promise<WorldApi> {
  const BASE = import.meta.env.BASE_URL;
  // dev only: ?scene=<folder under the site root> views another published export (a test, side by side)
  const alt = import.meta.env.DEV ? new URLSearchParams(location.search).get('scene') : null;
  const ROOT = alt ? `${BASE}${alt}/` : `${BASE}scene/`;
  const fallback = async () => (await import('../stills/world')).startWorld(hooks);
  const M = (await fetch(`${ROOT}manifest.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Manifest | null;
  const probe = document.createElement('canvas').getContext('webgl2');
  probe?.getExtension('WEBGL_lose_context')?.loseContext();
  if (!M || !M.static || !probe) return fallback();
  const V_ = M.version ? `?v=${M.version}` : '';
  const url = (f: string) => `${ROOT}${f}${V_}`;

  const stage = document.getElementById('stage')!;
  const N = TOUR.count;
  const isMobile = () => innerWidth < 761;
  const small = isMobile() || (navigator as unknown as { deviceMemory?: number }).deviceMemory! <= 4;
  const holds = new Map(TOUR.chapters.map((c) => [c.name, c.hold] as const));

  const canvas = document.createElement('canvas'); canvas.className = 'scene'; canvas.setAttribute('aria-hidden', 'true');
  const frame = document.createElement('div'); frame.className = 'frame';
  const ov = document.createElement('div'); ov.id = 'labels'; ov.className = 'ov';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'units');
  ov.appendChild(svg); frame.append(ov); stage.prepend(canvas, frame);

  /* ------------------------------------------------------------------------ renderer and loading -- */
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', reversedDepthBuffer: true, stencil: false });
  } catch (err) {
    console.warn('[scene] no WebGL2 renderer, showing the stills', err);
    canvas.remove(); frame.remove();
    return fallback();
  }
  renderer.setClearColor(0x0d1418, 1);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(TOUR.fov, 16 / 9, 1.5, 32000);
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

  let total = 0, loaded = 0;
  const progress = () => hooks.onProgress(Math.min(0.97, 0.05 + 0.92 * (loaded / Math.max(1, total))));
  const track = <T,>(p: Promise<T>): Promise<T> => { total++; progress(); return p.finally(() => { loaded++; progress(); }); };
  // srgb: a colour image (original or baked), decoded to linear by the GPU before filtering; repeat: a tiling photo
  const tex = (file: string, o: { mip?: boolean; nearest?: boolean; srgb?: boolean; repeat?: boolean } = {}) => track((async () => {
    const r = await fetch(url(file)); if (!r.ok) throw new Error(`${file}: ${r.status}`);
    const bm = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const t = new THREE.Texture(bm as unknown as HTMLImageElement);
    t.flipY = false; t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    const mip = o.mip !== false && !o.nearest;
    t.generateMipmaps = mip;
    t.minFilter = o.nearest ? THREE.NearestFilter : mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.magFilter = o.nearest ? THREE.NearestFilter : THREE.LinearFilter;
    t.anisotropy = mip ? maxAniso : 1;
    t.needsUpdate = true;
    return t;
  })());
  const glb = (file: string) => track(gltf.loadAsync(url(file)));
  const meshesOf = (g: { scene: THREE.Object3D }) => { const out: THREE.Mesh[] = []; g.scene.updateMatrixWorld(true); g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); }); return out; };
  // a glTF's own hierarchy stays whole: meshopt quantization keeps each mesh's decoding scale and offset on its node
  // the order goes on the meshes only: a Group's renderOrder sorts its whole subtree before anything outside it (the
  // sea's -1 on its root put it before the sky dome, which then painted over it)
  const addAll = (g: { scene: THREE.Object3D }, order = 0) => { if (order) g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.renderOrder = order; }); scene.add(g.scene); };

  const lutU = { uLut: { value: null as THREE.Texture | null }, uLutP: { value: new THREE.Vector3(M.lut.n, M.lut.lo, M.lut.hi) },
    uSky: { value: null as THREE.Texture | null }, uSkyU0: { value: M.sky?.u0 ?? 0.5 } };
  const shader = (fs: string, vs: string, extra: Record<string, THREE.IUniform> = {}, o: Partial<THREE.ShaderMaterialParameters> = {}) =>
    new THREE.ShaderMaterial({ uniforms: { ...lutU, ...extra }, vertexShader: vs, fragmentShader: fs, side: THREE.DoubleSide, ...o });

  /* ------------------------------------------------------------------- the scene, first what frames it -- */
  const [lut, sky] = await Promise.all([tex(M.lut.file, { mip: false }), M.sky ? tex(small && M.sky.file2k ? M.sky.file2k : M.sky.file, { mip: false }) : Promise.resolve(null)])
    .catch((err) => { console.error('[scene]', err); return [null, null] as const; });
  if (!lut) { renderer.dispose(); canvas.remove(); frame.remove(); return fallback(); }
  lutU.uLut.value = lut; lutU.uSky.value = sky;
  if (sky) {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(20000, 64, 32), shader(FS_SKY, VS_WORLD, {}, { side: THREE.BackSide, depthWrite: false, depthTest: false }));
    dome.renderOrder = -10; dome.frustumCulled = false;
    dome.onBeforeRender = (_r, _s, cam) => { dome.position.copy(cam.position); dome.updateMatrixWorld(); };
    scene.add(dome);
  }

  const groundU: Record<string, THREE.IUniform> = {};
  const essentials: Promise<unknown>[] = [];
  if (M.terrain) {
    const T = M.terrain;
    // finest last: uW0 the whole terrain, uW2 the site
    const wins = [...T.windows].sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0)).slice(0, 3);
    while (wins.length < 3) wins.push(wins[wins.length - 1]);
    // the materials copy their uniforms when made: make them once the windows' textures are in
    essentials.push(Promise.all([Promise.all(wins.map((w) => tex(small && w.file2k ? w.file2k : w.file))), glb(T.glb), T.sea ? glb(T.sea) : null,
      T.sunvis ? tex(T.sunvis.file, { mip: false }) : Promise.resolve(null)])
      .then(([ts, G, Gs, vis]) => {
        ts.forEach((t, i) => {
          const w = wins[i];
          groundU[`uW${i}`] = { value: t };
          groundU[`uR${i}`] = { value: new THREE.Vector4(w.x0, w.z0, 1 / (w.x1 - w.x0), 1 / (w.z1 - w.z0)) };
        });
        const terrainMat = shader(FS_TERRAIN, VS_WORLD, groundU, { side: THREE.FrontSide });
        for (const m of meshesOf(G)) m.material = terrainMat;
        addAll(G);
        const sunE = new THREE.Vector3(...(M.sun?.color ?? [1, 0.58, 0.31])).multiplyScalar((M.sun?.strength ?? 0) * (M.film_exposure ?? 1));
        const sv = T.sunvis;
        const sunU = { uSunDir: { value: new THREE.Vector3(...(M.sun?.dir ?? [0, 1, 0])).normalize() }, uSunE: { value: sunE },
          // without the map every point is off it (in the sun)
          uVis: { value: vis }, uRV: { value: sv && vis ? new THREE.Vector4(sv.x0, sv.z0, 1 / (sv.x1 - sv.x0), 1 / (sv.z1 - sv.z0)) : new THREE.Vector4(1e9, 1e9, 1, 1) } };
        // the terrain's heights, for the sea's reflections: rendered once from straight above into a float target
        const hU = { uH: { value: null as THREE.Texture | null }, uHR: { value: new THREE.Vector4() }, uHOn: { value: 0 } };
        const [bx0, bx1, bz0, bz1] = T.bounds ?? [0, 1, 0, 1];
        if (T.bounds && renderer.extensions.has('EXT_color_buffer_float')) {
          const rt = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false,
            minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
          const hs = new THREE.Scene();
          const hm = new THREE.ShaderMaterial({ vertexShader: VS_WORLD, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
            fragmentShader: 'varying vec3 vP; varying vec3 vN; void main() { gl_FragColor = vec4(vP.y, 0.0, 0.0, 1.0); }' });
          for (const m of meshesOf(G)) { const c = new THREE.Mesh(m.geometry, hm); c.matrixAutoUpdate = false; c.matrix.copy(m.matrixWorld); c.matrixWorld.copy(m.matrixWorld); c.frustumCulled = false; hs.add(c); }
          const w = bx1 - bx0, h = bz1 - bz0;
          const oc = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 1, 4000);
          oc.position.set((bx0 + bx1) / 2, 2000, (bz0 + bz1) / 2); oc.up.set(0, 0, -1); oc.lookAt((bx0 + bx1) / 2, 0, (bz0 + bz1) / 2); oc.updateMatrixWorld();
          const prevClear = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
          renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(hs, oc); renderer.setRenderTarget(null);
          renderer.setClearColor(prevClear, prevA);
          hm.dispose();
          // the target's v runs up the image: its top row is the camera's up, three.js -z (bz0)
          Object.assign(hU, { uH: { value: rt.texture }, uHR: { value: new THREE.Vector4(bx0, bz1, 1 / w, 1 / h) }, uHOn: { value: 1 } });
        }
        if (Gs) { const seaMat = shader(FS_SEA, VS_WORLD, { ...groundU, ...sunU, ...hU }, { defines: { MARCH: small ? 24 : 40, MARCH_GROW: small ? '1.32' : '1.2' } }); for (const m of meshesOf(Gs)) m.material = seaMat; addAll(Gs, -1); }
      }));
  }
  const glassMat = shader(FS_GLASS, VS_WORLD, { uF0: { value: 0.045 }, uTint: { value: new THREE.Vector3(0.012, 0.014, 0.016) }, uBase: { value: 0.18 } }, { transparent: true, depthWrite: false });
  const waterMat = shader(FS_GLASS, VS_WORLD, { uF0: { value: 0.02 }, uTint: { value: new THREE.Vector3(0.0, 0.02, 0.03) }, uBase: { value: 0.06 } }, { transparent: true, depthWrite: false });
  let hasWater = false;
  // the PBR photos, each loaded once (phones: 1k)
  const photos = new Map<string, Promise<THREE.Texture>>();
  const photo = (set: string) => {
    const s = M.detail_sets?.[set];
    if (!s) return Promise.reject(new Error(`no photo ${set}`));
    if (!photos.has(set)) photos.set(set, tex(small && s.file1k ? s.file1k : s.file, { srgb: true, repeat: true }));
    return photos.get(set)!;
  };
  for (const [name, g] of Object.entries(M.static)) {
    const files = small ? [g.albedo2k ?? g.albedo, g.light2k ?? g.light, g.extra2k ?? g.extra] : [g.albedo, g.light, g.extra];
    const keys = (g.detail ?? []).filter((k) => M.details?.[k]);
    essentials.push(Promise.all([glb(g.glb), tex(files[0], { srgb: g.albedo_srgb }), tex(files[1]), tex(files[2]), Promise.all(keys.map((k) => photo(M.details![k].set)))])
      .then(([G, a, l, x, ph]) => {
        const maps = { uAlb: { value: a }, uLight: { value: l }, uExtra: { value: x } };
        const defs = g.albedo_srgb ? { ALB_SRGB: 1 } : {};
        const base = shader(FS_STATIC, VS_STATIC, maps, { defines: defs });
        const byKey = new Map(keys.map((k, i) => {
          const d = M.details![k];
          // Blender's Euler XYZ is Rz Ry Rx: three.js order 'ZYX'
          const R = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(d.rot[0], d.rot[1], d.rot[2], 'ZYX')));
          return [k, shader(FS_STATIC, VS_STATIC, { ...maps, uPhoto: { value: ph[i] }, uSat: { value: d.sat }, uBlend: { value: d.blend },
            uMapS: { value: new THREE.Vector3(...d.scale) }, uMapR: { value: R }, uMapL: { value: new THREE.Vector3(...d.loc) } }, { defines: { ...defs, DETAIL: 1 } })] as const;
        }));
        // one primitive per finish: its glTF material's name is the finish's key
        for (const m of meshesOf(G as { scene: THREE.Object3D })) { m.material = byKey.get((m.material as THREE.Material).name) ?? base; m.name = name; }
        addAll(G as { scene: THREE.Object3D });
      }));
    if (g.glass) essentials.push(glb(g.glass).then((G) => {
      for (const m of meshesOf(G)) {
        const water = /water|pool/i.test((m.material as THREE.Material).name || m.name);
        hasWater ||= water;
        m.material = water ? waterMat : glassMat;
      }
      addAll(G, 2);
    }));
  }
  const essentialsDone = Promise.all(essentials);
  const ok = await essentialsDone.then(() => true).catch((err) => { console.error('[scene] the scene did not load', err); return false; });
  if (!ok) { renderer.dispose(); canvas.remove(); frame.remove(); return fallback(); }
  if (M.pool && !hasWater) glb(M.pool.glb).then((G) => { for (const m of meshesOf(G)) m.material = waterMat; addAll(G, 2); dirty = true; }).catch((e) => console.warn('[scene] pool', e));

  /* ------------------------------------------------------------------------------- the plants, after -- */
  const CELL = 140;
  // kinds with a finer mesh: smaller cells, the finer mesh for the cells near the camera (nearer on phones: the
  // coarse olive's enlarged leaves read as shards up close, and the finer mesh is only 0.7 MB)
  const CELL_HI = 48, NEAR = small ? 25 : 40;
  // small plants stop being drawn far off (a lavender is under a pixel at 300 m); trees and props always draw
  const plantMeshes: THREE.InstancedMesh[] = [];
  const reach = (p: { tris?: number; count: number }) => ((p.tris ?? 9999) <= 800 ? 320 : p.count > 1000 ? 650 : Infinity);
  const cullPlants = () => {
    for (const im of plantMeshes) {
      const s = im.boundingSphere!, d = camera.position.distanceTo(s.center) - s.radius;
      const hi = im.userData.hi as THREE.InstancedMesh | undefined;
      im.visible = d < im.userData.reach && !(hi && d < NEAR);
      if (hi) hi.visible = d < NEAR;
    }
  };
  const loadPlants = async () => {
    if (!M.plants || !M.instances || !M.probes) return;
    const [bin, probes] = await Promise.all([
      fetch(url(M.instances.file)).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }),
      tex(M.probes.file, { nearest: true }),
    ]);
    const X = new Float32Array(bin), S = M.instances.stride;
    const plantU = { uProbes: { value: probes }, uPer: { value: M.probes.per }, uPW: { value: M.probes.width } };
    const mtx = new THREE.Matrix4();
    // the biggest populations first: the trees and hedges carry the gardens
    const order = [...M.plants].sort((a, b) => b.count - a.count);
    await Promise.all(order.map(async (p) => {
      const hiOn = !!p.hi && NEAR > 0;
      const [G, alb, H] = await Promise.all([glb(p.glb), p.albedo ? tex(small && p.albedo1k ? p.albedo1k : p.albedo, { srgb: p.albedo_srgb }) : Promise.resolve(null), hiOn ? glb(p.hi!.glb) : Promise.resolve(null)]);
      const node = meshesOf(G)[0];
      if (!node) return;
      const nodeH = H ? meshesOf(H)[0] : undefined;
      const procedural = !p.albedo || !node.geometry.getAttribute('uv');
      const defs = { ...(procedural ? { PROCEDURAL: 1 } : {}), ...(node.geometry.getAttribute('_pattern2') ? { TWO_SIDED: 1 } : {}), ...(p.albedo_srgb ? { ALB_SRGB: 1 } : {}) };
      const mat = shader(FS_PLANT, VS_PLANT, { ...plantU, uAlb: { value: alb } }, { defines: defs });
      // one instanced mesh per patch of ground, so the camera culls what it does not see
      const size = nodeH ? CELL_HI : CELL;
      const cells = new Map<string, number[]>();
      for (let j = 0; j < p.count; j++) {
        const i = p.start + j, o = i * S;
        const key = `${Math.floor(X[o + 9] / size)},${Math.floor(X[o + 11] / size)}`;
        (cells.get(key) ?? cells.set(key, []).get(key)!).push(i);
      }
      // the mesh's node holds its quantization's decoding transform: it goes under every instance's own
      const build = (src: THREE.Mesh, ids: number[], iid: THREE.InstancedBufferAttribute, tint: THREE.InstancedBufferAttribute) => {
        const base = src.geometry as THREE.BufferGeometry, nodeM = src.matrixWorld;
        const g = new THREE.BufferGeometry();
        for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
        if (base.index) g.setIndex(base.index);
        g.setAttribute('aIid', iid); g.setAttribute('aTint', tint);
        const im = new THREE.InstancedMesh(g, mat, ids.length);
        ids.forEach((i, n) => {
          const o = i * S;
          mtx.set(X[o], X[o + 3], X[o + 6], X[o + 9], X[o + 1], X[o + 4], X[o + 7], X[o + 10], X[o + 2], X[o + 5], X[o + 8], X[o + 11], 0, 0, 0, 1);
          im.setMatrixAt(n, mtx.multiply(nodeM));
        });
        im.computeBoundingSphere();
        im.name = p.name;
        return im;
      };
      for (const ids of cells.values()) {
        const iid = new Float32Array(ids.length), tint = new Float32Array(ids.length * 3);
        ids.forEach((i, n) => { const o = i * S; iid[n] = i; tint.set([X[o + 12], X[o + 13], X[o + 14]], n * 3); });
        const aI = new THREE.InstancedBufferAttribute(iid, 1), aT = new THREE.InstancedBufferAttribute(tint, 3);
        const im = build(node, ids, aI, aT);
        im.userData.reach = reach(p);
        if (nodeH) {
          const hm = build(nodeH, ids, aI, aT);
          hm.visible = false; im.userData.hi = hm; scene.add(hm);
        }
        plantMeshes.push(im);
        scene.add(im);
      }
      dirty = true;
    }));
  };

  /* -------------------------------------------------------- the scroll: chapters and the playhead -- */
  interface Stop { name: string; el: HTMLElement; top: number; h: number }
  let stops: Stop[] = [];
  let keys: [number, number][] = [];   // (scroll y, frame), increasing
  const vh = () => innerHeight;
  const measure = () => {
    stops = Array.from(document.querySelectorAll<HTMLElement>('[data-cam]')).map((el) => ({ name: el.dataset.cam!, el, top: el.getBoundingClientRect().top + scrollY, h: el.offsetHeight }));
    // a chapter's band: from when its section reaches the middle of the window to when the next one does
    const tour = stops.filter((s) => holds.has(s.name));
    const H = vh(), maxY = Math.max(1, document.documentElement.scrollHeight - H);
    const gallery = document.getElementById('gallery');
    const endY = gallery ? Math.min(maxY, gallery.getBoundingClientRect().top + scrollY - H * 0.6) : maxY;
    const band = tour.map((s, i) => [i === 0 ? 0 : s.top - H * 0.5, i < tour.length - 1 ? tour[i + 1].top - H * 0.5 : endY]);
    // a flight takes scroll in proportion to its frames, centred on the boundary, leaving each hold at least 30 % of its band
    const per = H * 0.021;
    const k: [number, number][] = [];
    for (let i = 0; i < tour.length; i++) {
      const [f0, f1] = holds.get(tour[i].name)!;
      const [a, b] = band[i];
      const len = b - a;
      const prevT = i > 0 ? (f0 - holds.get(tour[i - 1].name)![1]) * per : 0;
      const nextT = i < tour.length - 1 ? (holds.get(tour[i + 1].name)![0] - f1) * per : 0;
      let inn = i > 0 ? prevT * 0.55 : 0, out = i < tour.length - 1 ? nextT * 0.45 : 0;
      const room = len * 0.7;
      if (inn + out > room) { const s = room / (inn + out); inn *= s; out *= s; }
      k.push([a + inn, f0], [b - out, f1]);
    }
    if (!k.length) k.push([0, 0]);
    k[0][0] = 0;
    k.push([maxY + 1, k[k.length - 1][1]]);
    keys = k;
  };
  const frameAt = (y: number) => {
    if (y <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [y1, f1] = keys[i];
      if (y <= y1) { const [y0, f0] = keys[i - 1]; return f0 + (f1 - f0) * ((y - y0) / Math.max(1e-6, y1 - y0)); }
    }
    return keys[keys.length - 1][1];
  };
  const sectionAt = (y: number) => {
    let name = stops[0]?.name ?? 'hero';
    for (const s of stops) if (y >= s.top - vh() * 0.5) name = s.name;
    const last = stops[stops.length - 1];
    if (last && y > last.top + last.h - vh() * 0.5) name = 'gallery';
    return name;
  };
  // the playhead: the scroll, smoothed by ScrollTrigger's scrub so a flick of the wheel glides rather than jumps
  const play = { p: 0 };
  let trigger: ScrollTrigger | null = null;
  const bindScroll = () => {
    trigger?.kill();
    const tw = gsap.fromTo(play, { p: 0 }, { p: 1, ease: 'none', paused: true });
    trigger = ScrollTrigger.create({ start: 0, end: 'max', scrub: 0.85, animation: tw });
  };
  /** the tour camera at a (fractional) frame */
  const camAt = (f: number): Cam => {
    const i = clamp(Math.floor(f), 0, N - 2), a = clamp(f - i, 0, 1);
    const r0 = TOUR.frames[i], r1 = TOUR.frames[i + 1];
    const L = (k: number) => r0[k] + (r1[k] - r0[k]) * a;
    return { p: [L(0), L(1), L(2)], t: [L(3), L(4), L(5)], fov: TOUR.fov, off: [L(6), 0] };
  };
  // the pointer turns the camera a little (fine pointers only)
  const look = { x: 0, y: 0, tx: 0, ty: 0 };
  const lookable = matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (lookable) addEventListener('pointermove', (e) => { look.tx = (e.clientX / innerWidth) * 2 - 1; look.ty = (e.clientY / innerHeight) * 2 - 1; }, { passive: true });
  const lookAround = (c: Cam): Cam => {
    if (Math.abs(look.x) + Math.abs(look.y) < 1e-4) return c;
    const f = sub(c.t, c.p), dist = Math.hypot(f[0], f[1], f[2]);
    const yaw = -look.x * 0.03, pitch = -look.y * 0.018;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    let d = norm([f[0] * cy - f[2] * sy, f[1], f[0] * sy + f[2] * cy]);
    const el = Math.asin(clamp(d[1], -0.99, 0.99)) + pitch, h = Math.hypot(d[0], d[2]) || 1;
    d = [(d[0] / h) * Math.cos(el), Math.sin(el), (d[2] / h) * Math.cos(el)];
    return { ...c, t: [c.p[0] + d[0] * dist, c.p[1] + d[1] * dist, c.p[2] + d[2] * dist] };
  };

  /* ------------------------------------------------- stills: viewpoints, rooms, pins over the scene -- */
  const stillImgs = new Map<string, HTMLImageElement>();
  const stillReady = new Map<string, Promise<void>>();
  const big = () => !isMobile() && Math.max(innerWidth, (innerHeight * 16) / 9) * (devicePixelRatio || 1) > 1480;
  const loadStill = (n: string) => {
    if (!stillReady.has(n)) {
      const im = new Image(); im.alt = ''; im.decoding = 'async'; im.draggable = false;
      im.src = `${BASE}renders/${n}${big() ? '' : '-1280'}.webp`;
      stillImgs.set(n, im); frame.insertBefore(im, ov);
      stillReady.set(n, im.decode().catch(() => undefined));
    }
    return stillReady.get(n)!;
  };
  let still = '', stillWant = '';
  const showStill = async (n: string) => {
    stillWant = n;
    if (n === still) return;
    if (n) await loadStill(n);
    if (stillWant !== n) return;
    const prev = still; still = n;
    if (n) stillImgs.get(n)!.classList.add('is-on');
    if (prev) stillImgs.get(prev)?.classList.remove('is-on');
    dirty = true;
  };

  /* ------------------------------------------------------------ modes: stations, rooms, pois -- */
  let mode: 'scroll' | 'station' | 'interior' | 'poi' = 'scroll';
  let active = '', station = -1, room = 'living', poi: string | null = null;
  let selected: string | null = null, hovered: string | null = null, filter = 'all', bfilter = 'all';
  const stillFor = () => (mode === 'station' ? 'st-' + STATIONS[station] : mode === 'interior' ? 'room-' + room : mode === 'poi' && poi && SV[poi] && poi !== active ? poi : '');
  const refresh = () => showStill(stillFor());
  let cam: Cam = camAt(0), fNow = 0;
  /** the camera of what is on screen: a still's, or the live one */
  const camNow = (): Cam => (still ? SV[still] : cam);

  /* -------------------------------------------------------------------------------- overlays -- */
  const geo = { left: 0, top: 0, iw: 0, ih: 0 };
  const layout = () => {
    const W = innerWidth, H = innerHeight;
    const iw = Math.max(W, (H * 16) / 9), ih = (iw * 9) / 16;
    let left = (W - iw) / 2;
    // phones see a narrow slice of the 16:9 picture: keep the camera's subject (where the lens shift puts it) in view
    if (isMobile()) left = clamp(W / 2 - (0.5 + camNow().off[0]) * iw, W - iw, 0);
    Object.assign(geo, { left, top: (H - ih) / 2, iw, ih });
    frame.style.width = `${iw}px`; frame.style.height = `${ih}px`;
    frame.style.transform = `translate(${left}px, ${geo.top}px)`;
  };
  const blockers = () => {
    const out: DOMRect[] = [];
    const panel = document.querySelector(`[data-cam="${active}"] .panel`);
    for (const e of [panel, document.querySelector('.rail')]) { const r = e?.getBoundingClientRect(); if (r && r.width && r.height && r.right > 0 && r.left < innerWidth) out.push(r); }
    return out;
  };
  const pins = PINS.map((h) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `pin pin--${h.kind}`; b.dataset.id = h.id;
    let subtitle = h.subtitle;
    if (h.id.startsWith('bld-')) { const homes = UNITS.filter((u) => u.building === h.id.slice(4)); subtitle = `${homes.filter((u) => u.status === 'available').length} of ${homes.length} homes available`; }
    b.innerHTML = '<span class="pin-dot"></span><span class="pin-card"><b class="pin-title"></b><span class="pin-sub"></span></span>';
    b.querySelector('.pin-title')!.textContent = h.title; b.querySelector('.pin-sub')!.textContent = subtitle;
    b.setAttribute('aria-label', `${h.title} · ${subtitle}`);
    b.addEventListener('pointerenter', () => b.classList.add('is-hover'));
    b.addEventListener('pointerleave', () => b.classList.remove('is-hover'));
    b.addEventListener('click', (e) => { e.stopPropagation(); openPoi(h.id); });
    ov.appendChild(b);
    return { h, el: b, x: 0, y: 0, ok: false };
  });
  const marks = MARKS.map((l, i) => {
    const el = document.createElement('div');
    el.className = 'lbl' + (l.home ? ' home' : '');
    el.innerHTML = '<div class="lbl-card"><b></b><span></span></div>';
    el.querySelector('b')!.textContent = l.title; el.querySelector('span')!.textContent = l.time;
    ov.appendChild(el);
    return { l, el, i, x: 0, y: 0, ok: false };
  });
  const roomSpots = ROOMS.map((r) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'hotspot'; b.dataset.room = r.id; b.textContent = r.label; b.hidden = true;
    b.addEventListener('click', () => goRoom(r.id));
    ov.appendChild(b);
    return { r, el: b };
  });
  const tip = document.createElement('div'); tip.className = 'lbl'; ov.appendChild(tip);

  // the apartments: one outline each, re-projected as the camera moves; shown when its façade faces the camera unblocked
  const unitPolys = new Map<string, SVGPolygonElement>();
  const unitTop = new Map<string, [number, number]>();
  for (const w of WUNITS) {
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.dataset.id = w.id; poly.style.display = 'none';
    poly.addEventListener('pointerenter', () => { hovered = w.id; recolor(); });
    poly.addEventListener('pointerleave', () => { if (hovered === w.id) { hovered = null; recolor(); } });
    poly.addEventListener('click', () => { focusUnit(w.id); hooks.onUnitPicked(w.id); });
    svg.appendChild(poly);
  }
  const unitsView = () => (mode === 'station' && still.startsWith('st-')) || (mode === 'scroll' && active === 'homes');
  const drawUnits = (c: Cam) => {
    unitPolys.clear(); unitTop.clear();
    const on = unitsView();
    const P = projector(c);
    for (const poly of Array.from(svg.children) as SVGPolygonElement[]) {
      const w = WUNITS.find((x) => x.id === poly.dataset.id)!;
      const pts: [number, number][] = [];
      let ok = on && dot(w.normal, sub(c.p, w.facade)) > 0 && !occluded(c.p, w.facade, w.building);
      if (ok) {
        const m = w.box;
        for (const cx of [-0.5, 0.5]) for (const cy of [-0.5, 0.5]) for (const cz of [-0.5, 0.5]) {
          const X = [m[0] * cx + m[4] * cy + m[8] * cz + m[12], m[1] * cx + m[5] * cy + m[9] * cz + m[13], m[2] * cx + m[6] * cy + m[10] * cz + m[14]];
          const q = P(X); if (q.z <= 0) ok = false;
          pts.push([q.u * geo.iw, q.v * geo.ih]);
        }
      }
      if (!ok) { poly.style.display = 'none'; continue; }
      const hp = hull(pts);
      poly.setAttribute('points', hp.map((q) => q.map((v) => v.toFixed(1)).join(',')).join(' '));
      poly.style.display = '';
      unitPolys.set(w.id, poly);
      unitTop.set(w.id, [hp.reduce((a, q) => a + q[0], 0) / hp.length, Math.min(...hp.map((q) => q[1]))]);
    }
    recolor();
  };
  const recolor = () => {
    for (const u of UNITS) {
      const poly = unitPolys.get(u.id); if (!poly) continue;
      const match = (filter === 'all' || String(u.type.beds) === filter) && (bfilter === 'all' || u.building === bfilter);
      poly.style.fill = match ? STATUS_COLOR[u.status] : STATUS_COLOR.muted;
      poly.dataset.st = match ? u.status : 'muted';
      poly.classList.toggle('is-dim', !match);
      poly.classList.toggle('is-hover', hovered === u.id && match);
      poly.classList.toggle('is-sel', selected === u.id);
    }
    const u = hovered ? UNITS.find((x) => x.id === hovered) : null;
    const at = hovered ? unitTop.get(hovered) : null;
    tip.classList.toggle('on', !!(u && at));
    if (u && at) {
      tip.innerHTML = `<div class="lbl-card"><b>${u.id}</b><span>${STATUS_LABEL[u.status]}${u.status === 'sold' ? '' : ' · ' + fmtPrice(u.price)}</span></div>`;
      tip.style.transform = `translate(${at[0]}px, ${at[1] - 6}px) translate(-50%, -100%)`;
    }
  };
  const overlays = () => {
    const c = camNow();
    const P = projector(c);
    for (const p of pins) { const q = P(p.h.pos); p.ok = q.z > 0 && q.u > 0.02 && q.u < 0.98 && q.v > 0.04 && q.v < 0.96; p.x = q.u * geo.iw; p.y = q.v * geo.ih; p.el.style.transform = `translate(${p.x - 8}px, ${p.y}px) translateY(-50%)`; }
    for (const m of marks) { const q = P(m.l.pos); m.ok = q.z > 0; m.x = q.u * geo.iw; m.y = q.v * geo.ih; m.el.style.transform = `translate(${m.x}px, ${m.y}px) translate(-50%, -100%)`; }
    for (const h of roomSpots) { const q = P(h.r.hotspot); h.el.style.transform = `translate(${q.u * geo.iw}px, ${q.v * geo.ih}px) translate(-50%, -50%)`; h.el.dataset.ok = String(q.z > 0 && q.u > 0.03 && q.u < 0.97 && q.v > 0.05 && q.v < 0.95); }
    drawUnits(c);
    hooks.onHeading?.(Math.atan2(c.t[0] - c.p[0], -(c.t[2] - c.p[2])));
    visibility();
  };
  /** what the overlays show: pins and labels only while the camera is at (or nearly at) the chapter's view */
  const atRest = () => {
    const h = holds.get(active === 'homes' || PIN_CHAPTERS.includes(active) || active === 'location' ? active : '');
    return !!h && fNow >= h[0] - 3 && fNow <= h[1] + 3;
  };
  const visibility = () => {
    const block = blockers();
    const covered = (wx: number, wy: number) => block.some((b) => wx > b.left - 230 && wx < b.right + 14 && wy > b.top - 24 && wy < b.bottom + 24);
    const kinds = active === 'homes' ? ['building'] : ['amenity', 'parking'];
    const rest = still ? mode === 'poi' || mode === 'station' : atRest();
    const pinsOn = PIN_CHAPTERS.includes(active) && mode !== 'interior' && !(active === 'homes' && selected) && rest;
    for (const p of pins) p.el.classList.toggle('is-on', pinsOn && p.ok && kinds.includes(p.h.kind) && !covered(geo.left + p.x, geo.top + p.y));
    const loc = stops.find((x) => x.name === 'location');
    const lp = loc ? clamp((scrollY - loc.top + vh() * 0.6) / vh(), 0, 1) : 0;
    for (const m of marks) m.el.classList.toggle('on', !still && active === 'location' && rest && m.ok && (m.l.home || lp > 0.12 + m.i * 0.14) && !block.some((b) => geo.left + m.x > b.left - 12 && geo.left + m.x < b.right + 12 && geo.top + m.y > b.top - 12 && geo.top + m.y < b.bottom + 40));
    for (const h of roomSpots) h.el.classList.toggle('on', mode === 'interior' && !h.el.hidden && h.el.dataset.ok === 'true');
    svg.style.opacity = unitsView() && (still || atRest()) ? '1' : '0';
  };

  /* ------------------------------------------------------------------------------------- api -- */
  const focusUnit = (id: string | null) => {
    selected = id;
    // the homes view shows every apartment; anywhere else, the sea-side viewpoint does
    if (id && !unitPolys.has(id)) {
      if (mode === 'interior') exitInterior(false);
      goStation(0);
    }
    recolor(); visibility();
  };
  const goStation = (i: number) => {
    if (mode === 'interior') exitInterior(false);
    station = (i + STATIONS.length) % STATIONS.length; mode = 'station';
    hooks.onStation?.(station); refresh();
  };
  const goRoom = (id: string) => {
    if (mode !== 'interior') { enterInterior(id); return; }
    room = id; roomSpots.forEach((h) => (h.el.hidden = h.r.id === id)); refresh();
  };
  const enterInterior = (id = 'living') => {
    if (selected) { selected = null; hooks.onUnitPicked(null); }
    mode = 'interior'; room = id;
    roomSpots.forEach((h) => (h.el.hidden = h.r.id === id));
    hooks.onInterior(true); refresh();
    document.querySelector('.look-hint')?.setAttribute('hidden', '');
  };
  const exitInterior = (back = true) => {
    if (mode !== 'interior') return;
    mode = 'scroll'; roomSpots.forEach((h) => (h.el.hidden = true));
    hooks.onInterior(false); if (back) refresh();
  };
  const openPoi = (id: string) => {
    if (active === 'homes' && id.startsWith('bld-')) {
      bfilter = id.slice(4); recolor(); hooks.onBuildingFilter?.(bfilter); return;
    }
    if (mode === 'interior') exitInterior(false);
    poi = id; mode = SV[id] && id !== active ? 'poi' : mode;
    pins.forEach((p) => p.el.classList.toggle('is-active', p.h.id === id));
    hooks.onInfo?.(id); refresh();
  };
  const closePoi = (back = true) => {
    if (!poi) return;
    poi = null; pins.forEach((p) => p.el.classList.remove('is-active'));
    hooks.onInfo?.(null);
    if (mode === 'poi') { mode = 'scroll'; if (back) refresh(); }
  };
  const onSection = (name: string, prev: string) => {
    if (poi) closePoi(false);
    if (hovered) { hovered = null; recolor(); }
    if (prev === 'homes' || mode === 'station') {
      station = -1; hooks.onStation?.(-1);
      if (mode === 'station') mode = 'scroll';
      if (selected) { selected = null; hooks.onUnitPicked(null); recolor(); }
    }
    if (prev === 'inside' && mode === 'interior') exitInterior(false);
    if (mode === 'poi') mode = 'scroll';
    hooks.onChapter?.(name);
    refresh();
  };

  /* -------------------------------------------------------------------------- camera and drawing -- */
  let dirty = true, sizeKey = '';
  const resize = () => {
    const W = innerWidth, H = innerHeight;
    // at most ~2.4 M pixels a frame, and never above 1.5 device pixels per CSS pixel
    const pr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2.4e6 / (W * H)));
    renderer.setPixelRatio(pr); renderer.setSize(W, H, false);
    sizeKey = `${W}x${H}@${pr}`;
    dirty = true;
  };
  const place = (c: Cam) => {
    // the full 16:9 picture is the frame; the window shows the part of it the layout puts on screen
    camera.position.set(c.p[0], c.p[1], c.p[2]);
    camera.up.set(0, 1, 0);
    camera.lookAt(c.t[0], c.t[1], c.t[2]);
    camera.fov = c.fov; camera.aspect = 16 / 9;
    camera.setViewOffset(geo.iw, geo.ih, -geo.left, -geo.top, innerWidth, innerHeight);
    // the lens shift: the picture moves sideways by off x its width, like Blender's shift_x
    camera.projectionMatrix.elements[8] -= (2 * c.off[0] * geo.iw) / innerWidth;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  };
  let lastY = -1, lastKey = '';
  let pose: Cam | null = null;   // dev: a camera set from the console (__world.pose), instead of the tour's
  const tick = () => {
    const y = play.p * (ScrollTrigger.maxScroll(window) || 1);
    const f = clamp(frameAt(y), 0, N - 1);
    look.x += (look.tx - look.x) * 0.06; look.y += (look.ty - look.y) * 0.06;
    if (scrollY !== lastY) {
      lastY = scrollY;
      const name = sectionAt(scrollY);
      if (name !== active) { const prev = active; active = name; onSection(name, prev); }
    }
    const key = `${f.toFixed(4)}|${look.x.toFixed(4)}|${look.y.toFixed(4)}|${sizeKey}|${still}`;
    if (key === lastKey && !dirty) return;
    lastKey = key; dirty = false; fNow = f;
    cam = pose ?? lookAround(camAt(f));
    layout();
    place(cam);
    cullPlants();
    renderer.render(scene, camera);
    overlays();
  };

  /* --------------------------------------------------------------------------------------- go -- */
  resize();
  measure();
  bindScroll();
  fNow = clamp(frameAt(scrollY), 0, N - 1);
  cam = camAt(fNow);
  active = sectionAt(scrollY);
  layout(); place(cam);
  // compile every material before the first frame shows, so the flight does not stall on its first turn
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  hooks.onChapter?.(active);
  overlays();
  hooks.onProgress(1);
  stage.classList.add('is-live');
  gsap.ticker.add(tick);
  let rs = 0;
  const relayout = () => { cancelAnimationFrame(rs); rs = requestAnimationFrame(() => { resize(); measure(); ScrollTrigger.refresh(); }); };
  addEventListener('resize', relayout, { passive: true });
  new ResizeObserver(relayout).observe(document.body);
  addEventListener('scroll', () => visibility(), { passive: true });
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); console.warn('[scene] WebGL context lost'); });

  // chapter links land where the camera has arrived (the hold), not where the section starts
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href')!.slice(1);
    const el = document.getElementById(id);
    const c = el?.dataset.cam ?? el?.querySelector<HTMLElement>('[data-cam]')?.dataset.cam;
    if (!c || !holds.has(c)) return;
    const i = TOUR.chapters.findIndex((x) => x.name === c);
    const y = keys[i * 2]?.[0];
    if (y === undefined) return;
    e.preventDefault();
    scrollTo({ top: c === 'hero' ? 0 : y + 2, behavior: 'auto' });
    history.replaceState(null, '', '#' + id);
  });

  // the plants stream in after the first picture; then the stills the visitor may open, when the browser is idle
  const plantsDone = loadPlants().catch((err) => console.error('[scene] plants', err));
  const idle = (cb: () => void) => ((window as unknown as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500)))(cb);
  plantsDone.then(() => idle(() => { (async () => { for (const n of ['st-south', 'st-east', 'st-north', 'st-west', 'room-living', 'room-kitchen', 'room-bedroom', 'room-terrace']) if (SV[n]) await loadStill(n); })(); }));

  let plantsLoaded = false;
  plantsDone.then(() => { plantsLoaded = true; dirty = true; });
  (window as unknown as Record<string, unknown>).__world = {
    state: () => ({ active, still, mode, station, room, poi, selected, frame: fNow, frames: N, plants: plantsLoaded,
      meshes: scene.children.length, calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
      units: unitPolys.size, pinsOn: pins.filter((p) => p.el.classList.contains('is-on')).map((p) => p.h.id), webgl: true }),
    keys: () => keys,
    plants: () => plantsDone,
    look: (x: number, y: number) => { look.tx = look.x = x; look.ty = look.y = y; dirty = true; },
    // dev server only: what is in the scene, by name, with world bounds and draw state; the scene itself
    ...(import.meta.env.DEV ? {
      objects: () => { const out: { name: string; type: string; visible: boolean; order: number; min: number[]; max: number[] }[] = [];
        scene.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const b = new THREE.Box3().setFromObject(m);
          out.push({ name: m.name || m.parent?.name || '', type: (m.material as THREE.ShaderMaterial).fragmentShader?.match(/varying[^;]*;/)?.[0] ?? '', visible: m.visible, order: m.renderOrder, min: b.min.toArray().map(Math.round), max: b.max.toArray().map(Math.round) }); });
        return out; },
      camera: () => ({ pos: camera.position.toArray(), near: camera.near, far: camera.far }),
      scene,
      show: (name: string, on: boolean) => { scene.traverse((o) => { if (o.name === name) o.visible = on; }); dirty = true; },
      pose: (p: V | null, t?: V, fov = 40) => { pose = p && t ? { p, t, fov, off: [0, 0] } : null; dirty = true; },
    } : {}),
  };
  return {
    focusUnit,
    setFilter: (b, bld) => { filter = b; bfilter = bld; recolor(); },
    station: (i) => goStation(i),
    enterInterior: () => enterInterior('living'),
    exitInterior: () => exitInterior(),
    goRoom: (id) => goRoom(id),
    setLighting: () => { /* one light: the scene's evening */ },
    openPoi,
    closePoi: () => closePoi(),
  };
}
