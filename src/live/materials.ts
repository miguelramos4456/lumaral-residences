/* The Blender materials, live. blender/build_world.py gives every static surface a Principled BSDF from one
   table: a linear colour, a tiled texture box-projected at a size in metres whose brightness modulates the
   colour (Map Range 0..0.6 -> 1 - mix .. 1 + 0.35 mix), a bump from that brightness, roughness and metalness.
   The same table, textures and tiling here (box projection in world space), so the live scene matches the
   renders' materials; the terrain shader mirrors the Blender terrain node tree. */
import * as THREE from 'three';

type Spec = { c: [number, number, number]; tex?: string; size?: number; rough: number; metal?: number; mix?: number; bump?: number; emit?: number };
const S = (c: [number, number, number], tex: string | undefined, size: number, rough: number, mix = 0.85, bump = 0.25, metal = 0): Spec => ({ c, tex, size, rough, mix, bump, metal });
/* blender/build_world.py assign() */
export const BLENDER_MATS: Record<string, Spec> = {
  render: S([0.90, 0.87, 0.82], 'stucco', 2.4, 0.88, 0.25), 'int-wall': S([0.90, 0.87, 0.82], 'stucco', 2.4, 0.88, 0.12),
  stone: S([0.80, 0.74, 0.63], 'paving', 1.4, 0.6, 0.6), path: S([0.86, 0.82, 0.74], 'paving', 2.2, 0.75, 0.5),
  roof: S([0.66, 0.63, 0.57], 'paving', 1.5, 0.9, 0.5), deck: S([0.62, 0.44, 0.29], 'deck', 2.0, 0.6, 0.8),
  terra: S([0.62, 0.30, 0.17], 'clay', 1.4, 0.7, 0.6), 'int-terracotta': S([0.62, 0.30, 0.17], 'clay', 1.4, 0.7, 0.6),
  wood: S([0.55, 0.38, 0.24], 'oak', 1.4, 0.55, 0.8, 0.1), 'int-oak': S([0.55, 0.38, 0.24], 'floor', 1.4, 0.55, 0.8, 0.1),
  lawn: S([0.25, 0.38, 0.12], 'grass', 2.2, 0.95, 0.8, 0.5), leaf: S([0.14, 0.22, 0.08], 'grass', 0.8, 0.9, 0.8, 0.6),
  'int-olive': S([0.14, 0.22, 0.08], 'grass', 0.8, 0.9, 0.8, 0.6), asphalt: S([0.13, 0.13, 0.13], 'asphalt', 9, 0.9, 0.6),
  soil: S([0.27, 0.20, 0.14], 'ground', 1.0, 0.95, 0.85, 0.6), white: S([0.88, 0.87, 0.84], undefined, 1, 0.45),
  canvas: S([0.80, 0.74, 0.64], 'linen', 0.9, 0.9, 0.4), 'int-linen': S([0.80, 0.74, 0.64], 'linen', 0.9, 0.9, 0.4),
  dark: S([0.05, 0.045, 0.04], undefined, 1, 0.35, 0, 0, 0.6), 'int-bronze': S([0.05, 0.045, 0.04], undefined, 1, 0.35, 0, 0, 0.6),
  metal: S([0.75, 0.76, 0.78], undefined, 1, 0.2, 0, 0, 1), 'int-brass': S([0.78, 0.58, 0.32], undefined, 1, 0.3, 0, 0, 1),
  'int-charcoal': S([0.17, 0.16, 0.15], 'linen', 0.45, 0.9, 0.4), 'int-travertine': S([0.85, 0.79, 0.69], 'marble', 1.1, 0.35, 0.5),
  solar: S([0.015, 0.03, 0.06], undefined, 1, 0.1, 0, 0, 0.4), tile: S([0.30, 0.66, 0.70], undefined, 1, 0.12),
  line: S([0.88, 0.88, 0.84], undefined, 1, 0.7), rock: S([0.62, 0.55, 0.46], 'rock', 3.0, 0.9, 0.9, 0.6),
  drystone: S([0.50, 0.44, 0.36], 'rock', 1.6, 0.95, 0.9, 0.8),
  lamp: { c: [1.0, 0.72, 0.42], rough: 1, emit: 8 }, 'int-glow': { c: [1.0, 0.72, 0.42], rough: 1, emit: 8 },
};
export const matKey = (name: string) => name.split('__')[0].split('.')[0];

const texCache = new Map<string, THREE.Texture>();
let aniso = 8;
export const setAnisotropy = (a: number) => (aniso = a);
const tile = (name: string) => {
  let t = texCache.get(name);
  if (!t) {
    t = new THREE.TextureLoader().load(import.meta.env.BASE_URL + `textures/${name}_diff_1k.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
    texCache.set(name, t);
  }
  return t;
};

/* box projection in world space + the brightness bump, shared by the static and terrain materials */
const TRI_VERT_PARS = /* glsl */ `varying vec3 vTriPos; varying vec3 vTriN;`;
const TRI_VERT = /* glsl */ `
  { vec4 tw4 = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
    tw4 = instanceMatrix * tw4;
    #endif
    vec3 tn = objectNormal;
    #ifdef USE_INSTANCING
    tn = mat3(instanceMatrix) * tn;
    #endif
    vTriPos = (modelMatrix * tw4).xyz; vTriN = normalize(mat3(modelMatrix) * tn); }`;
const TRI_FRAG_PARS = /* glsl */ `
  varying vec3 vTriPos; varying vec3 vTriN;
  vec3 triW() { vec3 w = pow(abs(normalize(vTriN)), vec3(4.0)); return w / (w.x + w.y + w.z); }
  vec3 tri(sampler2D t, float size) { vec3 w = triW(); vec3 p = vTriPos / size;
    return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz).rgb * w.y + texture2D(t, p.xy).rgb * w.z; }
  float bw(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  // Blender's Bump node from a height in screen space: tilt the normal along the height's gradient
  vec3 bumpN(vec3 n, float h, float strength) {
    vec3 p = -vViewPosition; vec3 dpx = dFdx(p), dpy = dFdy(p);
    vec3 r1 = cross(dpy, n), r2 = cross(n, dpx); float det = dot(dpx, r1);
    vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    return normalize(abs(det) * n - strength * g);
  }`;

/** a static surface from its Blender material name (null: not in the table) */
export function blenderMaterial(name: string): THREE.Material | null {
  const s = BLENDER_MATS[matKey(name)];
  if (!s) return null;
  const color = new THREE.Color().setRGB(s.c[0], s.c[1], s.c[2]);
  if (s.emit) {
    const m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: Math.min(4, s.emit * 0.45), roughness: 1 });
    m.name = name; return m;
  }
  const m = new THREE.MeshStandardMaterial({ color, roughness: s.rough, metalness: s.metal ?? 0 });
  m.name = name;
  if (!s.tex) return m;
  const t = tile(s.tex), size = s.size ?? 2, mix = s.mix ?? 0.85, bump = s.bump ?? 0.25;
  // a lawn is never one even green: broad drier and lusher patches, and a second, finer grain that hides the
  // repeat of the single grass texture
  const lawn = matKey(name) === 'lawn' ? `
        triB = mix(triB, bw(tri(uTri, ${(size * 0.31).toFixed(3)})), 0.45);
        float lp = fbm(vTriPos * 0.07, 4), lq = fbm(vTriPos * 0.6 + 17.0, 2);
        diffuseColor.rgb *= mix(vec3(0.80, 0.90, 0.74), vec3(1.16, 1.06, 0.80), smoothstep(0.3, 0.7, lp)) * mix(0.9, 1.06, lq);` : '';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTri = { value: t };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + TRI_VERT_PARS)
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + TRI_VERT);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uTri;\n' + TRI_FRAG_PARS + (lawn ? NOISE : ''))
      .replace('#include <map_fragment>', `#include <map_fragment>
        float triB = bw(tri(uTri, ${size.toFixed(3)}));${lawn}
        diffuseColor.rgb *= mix(${(1 - mix).toFixed(3)}, ${(1 + mix * 0.35).toFixed(3)}, clamp(triB / 0.6, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = bumpN(normal, triB, ${(bump * 0.06).toFixed(4)});`);
  };
  m.customProgramCacheKey = () => `tri-${s.tex}-${size}-${mix}-${bump}-${lawn ? 1 : 0}`;
  return m;
}

/* the Blender terrain node tree: vertex colours x aerial detail x grass grain, dry patches, darker scrub,
   sand on the beach (mask in the colour's alpha), rock on steep slopes */
const NOISE = /* glsl */ `
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
  float fbm(vec3 p, int oct) { float a = 0.5, s = 0.0, n = 0.0; for (int i = 0; i < 6; i++) { if (i >= oct) break; s += a * vnoise(p); n += a; p *= 2.03; a *= 0.5; } return s / n; }`;
export function terrainMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const T = { uHills: tile('hills'), uGrass: tile('grass'), uSand: tile('sand'), uRock: tile('rock') };
  m.onBeforeCompile = (sh) => {
    for (const [k, v] of Object.entries(T)) sh.uniforms[k] = { value: v };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + TRI_VERT_PARS)
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + TRI_VERT);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uHills, uGrass, uSand, uRock;\n' + TRI_FRAG_PARS + NOISE)
      .replace('#include <color_fragment>', `
        #if defined( USE_COLOR_ALPHA )
          vec3 base = vColor.rgb; float sandW = vColor.a;
        #elif defined( USE_COLOR )
          vec3 base = vColor; float sandW = 0.0;
        #else
          vec3 base = vec3(0.3, 0.28, 0.2); float sandW = 0.0;
        #endif
        float hb = bw(tri(uHills, 34.0));
        base *= mix(0.55, 1.35, clamp(hb / 0.6, 0.0, 1.0));
        base *= mix(0.7, 1.15, clamp(bw(tri(uGrass, 6.0)) / 0.6, 0.0, 1.0));
        base = mix(base, vec3(0.36, 0.30, 0.17), clamp((fbm(vTriPos * 0.006, 5) - 0.42) / 0.26, 0.0, 1.0) * 0.55);
        base = mix(base, vec3(0.11, 0.14, 0.07), clamp((fbm(vTriPos * 0.05, 3) - 0.35) / 0.35, 0.0, 1.0) * 0.35);
        base = mix(base, vec3(0.86, 0.74, 0.56) * tri(uSand, 5.0), clamp(sandW, 0.0, 1.0));
        float slope = clamp((0.92 - normalize(vTriN).y) / 0.20, 0.0, 1.0);
        base = mix(base, vec3(0.42, 0.37, 0.30) * tri(uRock, 22.0), slope);
        diffuseColor.rgb = base;`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = bumpN(normal, hb, 0.035);');
  };
  m.customProgramCacheKey = () => 'terrain';
  return m;
}
