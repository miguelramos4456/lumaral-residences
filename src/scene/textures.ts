import * as THREE from 'three';

/* CC0 photo-scanned textures (Poly Haven, see public/textures/CREDITS.md), applied with world-space
   triplanar mapping so merged / instanced procedural geometry needs no UVs and never stretches. */

export type TexName =
  | 'stucco' | 'paving' | 'deck' | 'clay' | 'oak' | 'floor' | 'sand'
  | 'grass' | 'hills' | 'linen' | 'marble' | 'asphalt' | 'rock' | 'ground';

// mean colour of each diffuse map (sRGB 0..1), used to normalise brightness so the palette stays in control
const AVG: Record<TexName, [number, number, number]> = {
  asphalt: [0.401, 0.385, 0.404], clay: [0.448, 0.354, 0.235], deck: [0.433, 0.204, 0.054],
  floor: [0.501, 0.376, 0.259], grass: [0.593, 0.516, 0.35], hills: [0.446, 0.382, 0.142],
  linen: [0.569, 0.673, 0.805], marble: [0.694, 0.617, 0.476], oak: [0.633, 0.495, 0.343],
  paving: [0.452, 0.401, 0.319], sand: [0.509, 0.45, 0.358], stucco: [0.843, 0.827, 0.816],
  rock: [0.431, 0.363, 0.205], ground: [0.583, 0.453, 0.307],
};
const HAS_NORMAL: TexName[] = ['stucco', 'paving', 'deck', 'clay', 'floor', 'sand', 'grass', 'linen', 'rock', 'ground'];

export interface TexSet { map: THREE.Texture; normal: THREE.Texture | null; avg: THREE.Vector3 }

export class TextureBank {
  private loader = new THREE.TextureLoader();
  private cache = new Map<TexName, TexSet>();
  constructor(private hiRes: boolean, private anisotropy: number) {}

  get(name: TexName): TexSet {
    let s = this.cache.get(name);
    if (s) return s;
    const base = import.meta.env.BASE_URL + 'textures/';
    const map = this.loader.load(`${base}${name}_diff_${this.hiRes ? '1k' : '512'}.webp`);
    map.colorSpace = THREE.SRGBColorSpace;
    const normal = HAS_NORMAL.includes(name) ? this.loader.load(`${base}${name}_nor_${this.hiRes ? '1k' : '512'}.webp`) : null;
    for (const t of [map, normal]) {
      if (!t) continue;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this.anisotropy;
    }
    const a = AVG[name];
    s = { map, normal, avg: new THREE.Vector3(...a.map((v) => Math.pow(v, 2.2)) as [number, number, number]) };
    this.cache.set(name, s);
    return s;
  }
}

export interface TriOpts {
  scale: number; // texture repeats per metre
  mode?: 'color' | 'detail'; // colour: use the texture's own colour; detail: only its luminance, tinted by material.color
  strength?: number; // 0..1 how strongly the texture modulates the base colour
  normal?: number; // normal map strength (0 = off)
  macro?: number; // 0..1, broad tonal variation
  grime?: number; // 0..1, subtle base weathering and rain streaks
  grimeBase?: number; // world Y at ground level (default 6)
  roughVar?: number; // 0..1, albedo-driven roughness variation
  tint?: THREE.ColorRepresentation; // extra colour multiplier
}

/** Patch a MeshStandardMaterial with world-space triplanar albedo (+ optional normal) mapping. */
export function triplanar(mat: THREE.MeshStandardMaterial, tex: TexSet, o: TriOpts) {
  const uniforms = {
    uTpMap: { value: tex.map },
    uTpNor: { value: tex.normal ?? tex.map },
    uTpScale: { value: o.scale },
    uTpAvg: { value: tex.avg },
    uTpStrength: { value: o.strength ?? 1 },
    uTpNorStrength: { value: tex.normal ? (o.normal ?? 0.8) : 0 },
    uTpMacro: { value: THREE.MathUtils.clamp(o.macro ?? 0, 0, 1) },
    uTpGrime: { value: THREE.MathUtils.clamp(o.grime ?? 0, 0, 1) },
    uTpGrimeBase: { value: o.grimeBase ?? 6 },
    uTpRoughVar: { value: THREE.MathUtils.clamp(o.roughVar ?? 0, 0, 1) },
    uTpTint: { value: new THREE.Color(o.tint ?? 0xffffff) },
  };
  const detail = o.mode === 'detail';
  mat.userData.tp = uniforms;
  mat.customProgramCacheKey = () => `tp-${JSON.stringify({
    mode: o.mode ?? 'color', scale: o.scale, strength: o.strength ?? 1,
    normal: tex.normal ? (o.normal ?? 0.8) : 0, macro: o.macro ?? 0,
    grime: o.grime ?? 0, grimeBase: o.grimeBase ?? 6,
    roughVar: o.roughVar ?? 0, tint: uniforms.uTpTint.value.getHexString(),
  })}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpNorm;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 tpW = vec4(transformed, 1.0);
        vec3 tpN = objectNormal;
        #ifdef USE_INSTANCING
          tpW = instanceMatrix * tpW;
          tpN = mat3(instanceMatrix) * tpN;
        #endif
        vTpPos = (modelMatrix * tpW).xyz;
        vTpNorm = normalize(mat3(modelMatrix) * tpN);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTpPos; varying vec3 vTpNorm;
        uniform sampler2D uTpMap; uniform sampler2D uTpNor; uniform float uTpScale; uniform vec3 uTpAvg;
        uniform float uTpStrength; uniform float uTpNorStrength;
        uniform float uTpMacro; uniform float uTpGrime; uniform float uTpGrimeBase;
        uniform float uTpRoughVar; uniform vec3 uTpTint;
        float tpRoughShift = 0.0;
        float tpHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tpNoise(vec2 p) {
          vec2 i = floor(p), f = smoothstep(vec2(0.0), vec2(1.0), fract(p));
          return mix(mix(tpHash(i), tpHash(i + vec2(1.0, 0.0)), f.x),
                     mix(tpHash(i + vec2(0.0, 1.0)), tpHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        vec3 tpN0() { return length(vTpNorm) > 1e-5 ? normalize(vTpNorm) : vec3(0.0, 1.0, 0.0); }
        vec3 tpW() { vec3 w = pow(abs(tpN0()), vec3(4.0)); return w / max(w.x + w.y + w.z, 1e-4); }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 w = tpW();
          vec3 p = vTpPos * uTpScale;
          vec3 t = texture2D(uTpMap, p.zy).rgb * w.x + texture2D(uTpMap, p.xz).rgb * w.y + texture2D(uTpMap, p.xy).rgb * w.z;
          float tpLum = dot(t, vec3(0.299, 0.587, 0.114));
          ${detail
            ? 'float k = dot(t, vec3(0.299, 0.587, 0.114)) / max(dot(uTpAvg, vec3(0.299, 0.587, 0.114)), 0.01); diffuseColor.rgb *= mix(1.0, k, uTpStrength);'
            : 'diffuseColor.rgb *= mix(vec3(1.0), t / max(uTpAvg, vec3(0.01)), uTpStrength);'}
          if (uTpMacro > 0.0) {
            vec2 mp = vec2(p.x * 0.091 - p.z * 0.061, p.x * 0.061 + p.z * 0.091) + vec2(0.37, 0.71);
            float ml = dot(texture2D(uTpMap, mp).rgb, vec3(0.299, 0.587, 0.114));
            float avgLum = max(dot(uTpAvg, vec3(0.299, 0.587, 0.114)), 0.01);
            float broad = 0.65 * clamp((ml / avgLum - 1.0) * 0.8, -1.0, 1.0)
                        + 0.35 * (tpNoise(vTpPos.xz * 0.19) * 2.0 - 1.0);
            diffuseColor.rgb *= 1.0 + uTpMacro * 0.12 * clamp(broad, -1.0, 1.0);
          }
          if (uTpGrime > 0.0) {
            float vertical = 1.0 - smoothstep(0.35, 0.85, abs(tpN0().y));
            float atBase = 1.0 - smoothstep(0.0, 1.2, vTpPos.y - uTpGrimeBase);
            float faceAxis = mix(vTpPos.x, vTpPos.z, step(abs(vTpNorm.z), abs(vTpNorm.x)));
            float streak = pow(tpNoise(vec2(faceAxis * 11.0, vTpPos.y * 0.09)), 3.0);
            float wear = vertical * uTpGrime * (0.12 * atBase + 0.035 * streak);
            float gray = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(gray), vertical * atBase * uTpGrime * 0.07);
            diffuseColor.rgb *= 1.0 - wear;
          }
          diffuseColor.rgb *= uTpTint;
          tpRoughShift = clamp((tpLum / max(dot(uTpAvg, vec3(0.299, 0.587, 0.114)), 0.01) - 1.0) * 0.5, -1.0, 1.0);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (uTpRoughVar > 0.0) roughnessFactor = clamp(roughnessFactor + tpRoughShift * uTpRoughVar * 0.15, 0.04, 1.0);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uTpNorStrength > 0.0) {
          vec3 w = tpW();
          vec3 p = vTpPos * uTpScale;
          vec3 wn = tpN0();
          vec3 nX = texture2D(uTpNor, p.zy).xyz * 2.0 - 1.0;
          vec3 nY = texture2D(uTpNor, p.xz).xyz * 2.0 - 1.0;
          vec3 nZ = texture2D(uTpNor, p.xy).xyz * 2.0 - 1.0;
          nX = vec3(nX.xy + wn.zy, abs(nX.z) * wn.x);
          nY = vec3(nY.xy + wn.xz, abs(nY.z) * wn.y);
          nZ = vec3(nZ.xy + wn.xy, abs(nZ.z) * wn.z);
          vec3 tn = normalize(nX.zyx * w.x + nY.xzy * w.y + nZ.xyz * w.z);
          vec3 worldN = normalize(mix(wn, tn, uTpNorStrength));
          normal = normalize((viewMatrix * vec4(worldN, 0.0)).xyz);
        }`,
      );
  };
  mat.needsUpdate = true;
  return mat;
}

/** Terrain: slope- and height-aware texturing over the art-directed vertex colours.
    - steep faces & cliffs: photo-scanned rock, triplanar (no stretching on near-vertical slopes) + its normal map
    - gentle slopes: aerial grass/rock at two scales, plus dry stony ground detail close to the camera
    - beach (aSand): sand with its normal map
    - large-scale tonal variation so the hills never read as one flat colour */
export function terrainTextures(mat: THREE.MeshStandardMaterial, hills: TexSet, sand: TexSet, rock: TexSet, ground: TexSet) {
  const uniforms = {
    uHills: { value: hills.map }, uHillsAvg: { value: hills.avg },
    uSand: { value: sand.map }, uSandAvg: { value: sand.avg }, uSandNor: { value: sand.normal ?? sand.map },
    uRock: { value: rock.map }, uRockAvg: { value: rock.avg }, uRockNor: { value: rock.normal ?? rock.map },
    uGround: { value: ground.map }, uGroundAvg: { value: ground.avg }, uGroundNor: { value: ground.normal ?? ground.map },
  };
  mat.customProgramCacheKey = () => 'terrain-tex-v2';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSand;\nvarying float vSand;\nvarying vec3 vTPos;\nvarying vec3 vTNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSand = aSand;\nvTPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vSand; varying vec3 vTPos; varying vec3 vTNrm;
        uniform sampler2D uHills; uniform vec3 uHillsAvg; uniform sampler2D uSand; uniform vec3 uSandAvg; uniform sampler2D uSandNor;
        uniform sampler2D uRock; uniform vec3 uRockAvg; uniform sampler2D uRockNor;
        uniform sampler2D uGround; uniform vec3 uGroundAvg; uniform sampler2D uGroundNor;
        float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
        float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        float terrRock = 0.0; float terrNear = 0.0;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float d = length(cameraPosition - vTPos);
          vec3 n = length(vTNrm) > 1e-5 ? normalize(vTNrm) : vec3(0.0, 1.0, 0.0);
          vec2 p = vTPos.xz;
          // slope & height masks (rock on steep faces, more rock higher up)
          float slope = 1.0 - n.y;
          terrRock = smoothstep(0.16, 0.42, slope + 0.10 * (tNoise(p / 40.0) - 0.5) + smoothstep(140.0, 420.0, vTPos.y) * 0.18);
          terrRock *= 1.0 - vSand;
          terrNear = 1.0 - smoothstep(60.0, 260.0, d);
          // gentle ground: aerial grass/rock at two scales + dry stony ground near the camera
          float h1 = lum(texture2D(uHills, p / 34.0).rgb) / lum(uHillsAvg);
          float h2 = lum(texture2D(uHills, p / 230.0 + 0.37).rgb) / lum(uHillsAvg);
          float hk = mix(1.0, h1 * 0.55 + h2 * 0.45, 0.85);
          float gk = lum(texture2D(uGround, p / 4.0).rgb) / lum(uGroundAvg);
          hk *= mix(1.0, gk, 0.55 * terrNear);
          // rock: triplanar (x/z projections on steep faces), its own colour
          vec3 w = pow(abs(n), vec3(4.0)); w /= max(w.x + w.y + w.z, 1e-4);
          vec3 rp = vTPos / 22.0;
          float rk = lum(texture2D(uRock, rp.zy).rgb * w.x + texture2D(uRock, rp.xz).rgb * w.y + texture2D(uRock, rp.xy).rgb * w.z) / lum(uRockAvg);
          vec3 rockCol = vec3(0.55, 0.49, 0.41) * mix(1.0, rk, 0.9);
          // sand
          float sk = lum(texture2D(uSand, p / 3.5).rgb) / lum(uSandAvg);
          sk = mix(sk, 1.0, smoothstep(60.0, 400.0, d));
          vec3 ground = diffuseColor.rgb * hk;
          // macro variation: sun-bleached and darker scrub patches at a few hundred metres scale
          float macro = tNoise(p / 180.0) * 0.6 + tNoise(p / 60.0) * 0.4;
          ground *= 0.86 + 0.28 * macro;
          vec3 col = mix(ground, rockCol, terrRock);
          diffuseColor.rgb = mix(col, diffuseColor.rgb * mix(1.0, sk, 0.7), vSand);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wn = length(vTNrm) > 1e-5 ? normalize(vTNrm) : vec3(0.0, 1.0, 0.0);
          vec2 p = vTPos.xz;
          // rock: whiteout-blended triplanar normals matching the triplanar albedo projection
          vec3 w = pow(abs(wn), vec3(4.0)); w /= max(w.x + w.y + w.z, 1e-4);
          vec3 rp = vTPos / 22.0;
          vec3 nX = texture2D(uRockNor, rp.zy).xyz * 2.0 - 1.0;
          vec3 nY = texture2D(uRockNor, rp.xz).xyz * 2.0 - 1.0;
          vec3 nZ = texture2D(uRockNor, rp.xy).xyz * 2.0 - 1.0;
          nX = vec3(nX.xy + wn.zy, abs(nX.z) * wn.x);
          nY = vec3(nY.xy + wn.xz, abs(nY.z) * wn.y);
          nZ = vec3(nZ.xy + wn.xy, abs(nZ.z) * wn.z);
          vec3 rockN = normalize(nX.zyx * w.x + nY.xzy * w.y + nZ.xyz * w.z);
          // ground/sand detail on gentle slopes (planar XZ projection is correct there)
          vec3 ng = texture2D(uGroundNor, p / 4.0).xyz * 2.0 - 1.0;
          vec3 ns = texture2D(uSandNor, p / 3.5).xyz * 2.0 - 1.0;
          vec2 dn = ng.xy * terrNear * 0.6 * (1.0 - vSand) + ns.xy * vSand * 0.5;
          vec3 flatN = normalize(vec3(wn.x + dn.x, wn.y, wn.z - dn.y));
          vec3 pn = normalize(mix(flatN, rockN, terrRock * 0.9));
          normal = normalize((viewMatrix * vec4(pn, 0.0)).xyz);
        }`,
      );
  };
  mat.needsUpdate = true;
}
