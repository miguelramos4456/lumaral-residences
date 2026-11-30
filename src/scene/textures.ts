import * as THREE from 'three';

/* CC0 photo-scanned textures (Poly Haven, see public/textures/CREDITS.md), applied with world-space
   triplanar mapping so merged / instanced procedural geometry needs no UVs and never stretches. */

export type TexName =
  | 'stucco' | 'paving' | 'deck' | 'clay' | 'oak' | 'floor' | 'sand'
  | 'grass' | 'hills' | 'linen' | 'marble' | 'asphalt';

// mean colour of each diffuse map (sRGB 0..1), used to normalise brightness so the palette stays in control
const AVG: Record<TexName, [number, number, number]> = {
  asphalt: [0.401, 0.385, 0.404], clay: [0.448, 0.354, 0.235], deck: [0.433, 0.204, 0.054],
  floor: [0.501, 0.376, 0.259], grass: [0.593, 0.516, 0.35], hills: [0.446, 0.382, 0.142],
  linen: [0.569, 0.673, 0.805], marble: [0.694, 0.617, 0.476], oak: [0.633, 0.495, 0.343],
  paving: [0.452, 0.401, 0.319], sand: [0.509, 0.45, 0.358], stucco: [0.843, 0.827, 0.816],
};
const HAS_NORMAL: TexName[] = ['stucco', 'paving', 'deck', 'clay', 'floor', 'sand', 'grass', 'linen'];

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
    const normal = HAS_NORMAL.includes(name) ? this.loader.load(`${base}${name}_nor_512.webp`) : null;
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
        vec3 tpW() { vec3 w = pow(abs(normalize(vTpNorm)), vec3(4.0)); return w / (w.x + w.y + w.z); }`,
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
            float vertical = 1.0 - smoothstep(0.35, 0.85, abs(normalize(vTpNorm).y));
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
          vec3 wn = normalize(vTpNorm);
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

/** Terrain: vertex colours keep the art direction; textures add real ground detail.
    aSand (0..1) blends from hillside ground texture to beach sand. */
export function terrainTextures(mat: THREE.MeshStandardMaterial, hills: TexSet, sand: TexSet) {
  const uniforms = {
    uHills: { value: hills.map }, uHillsAvg: { value: hills.avg },
    uSand: { value: sand.map }, uSandAvg: { value: sand.avg },
    uSandNor: { value: sand.normal ?? sand.map },
  };
  mat.customProgramCacheKey = () => 'terrain-tex';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSand;\nvarying float vSand;\nvarying vec3 vTPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSand = aSand;\nvTPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vSand; varying vec3 vTPos;
        uniform sampler2D uHills; uniform vec3 uHillsAvg; uniform sampler2D uSand; uniform vec3 uSandAvg; uniform sampler2D uSandNor;
        float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float d = length(cameraPosition - vTPos);
          vec2 p = vTPos.xz;
          // two scales of the aerial ground texture break up visible tiling
          float h1 = lum(texture2D(uHills, p / 38.0).rgb) / lum(uHillsAvg);
          float h2 = lum(texture2D(uHills, p / 260.0 + 0.37).rgb) / lum(uHillsAvg);
          float hk = mix(1.0, h1 * 0.6 + h2 * 0.4, 0.75);
          float sk = lum(texture2D(uSand, p / 3.5).rgb) / lum(uSandAvg);
          sk = mix(sk, 1.0, smoothstep(60.0, 400.0, d));
          diffuseColor.rgb *= mix(hk, mix(1.0, sk, 0.7), vSand);
        }`,
      );
  };
  mat.needsUpdate = true;
}
