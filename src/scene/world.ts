import * as THREE from 'three';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import type { AppHooks, WorldApi } from '../main';
import { UNITS, SHOW_UNIT_ID, STATUS_LABEL, fmtPrice, PLINTH, FLOOR_H, BUILDINGS, UNIT_W, BUILDING_D, TERRACE_D } from '../data/units';
import { createInteract, type Hotspot, type BuildingHit } from './interact';
import { PRESETS, clonePreset, lerpPreset, waterUniforms, skyUniforms, buildTerrain, makeSea, makeSky, PLATEAU, heightAt } from './env';
import { makeMaterials, nextFrame } from './kit';
import { buildBackdrop } from './backdrop';
import { buildRoad } from './road';
import { makeOlive } from './foliage2';
import { buildBuildings, STATUS_COLOR } from './buildings';
import { buildSite } from './site';
import { buildRegion } from './region';
import { buildInterior, type RoomId } from './interior';
import { loadProps, availableModels, type PropSpec } from './glb';
import { TextureBank, triplanar, terrainTextures } from './textures';
import { makeMaterial } from './materials';

gsap.registerPlugin(ScrollTrigger);

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/* Camera moves are interpolated in spherical coordinates around the look-at point, so the camera
   arcs around the buildings like a drone instead of travelling in straight lines through them. */
interface Sph { lr: number; th: number; ph: number }
const toSph = (p: THREE.Vector3, t: THREE.Vector3): Sph => {
  const dx = p.x - t.x, dy = p.y - t.y, dz = p.z - t.z;
  const r = Math.max(Math.hypot(dx, dy, dz), 0.01);
  return { lr: Math.log(r), th: Math.atan2(dx, dz), ph: Math.acos(Math.min(1, Math.max(-1, dy / r))) };
};
const fromSph = (out: THREE.Vector3, t: THREE.Vector3, lr: number, th: number, ph: number) => {
  const r = Math.exp(lr);
  return out.set(t.x + r * Math.sin(ph) * Math.sin(th), t.y + r * Math.cos(ph), t.z + r * Math.sin(ph) * Math.cos(th));
};
const wrapTo = (a: number, ref: number) => ref + Math.atan2(Math.sin(a - ref), Math.cos(a - ref));
interface Pose { p: V3; t: V3; fit?: number; off?: [number, number]; offM?: [number, number] }

/* Motion language: slow, weighty, cinematic. */
const EASE_FLY = 'power3.inOut';
const DUR_FLY = 2.8;
const SCRUB = 2.2; // seconds the camera takes to catch up with the scroll position

export async function startWorld(hooks: AppHooks): Promise<WorldApi> {
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  const stage = document.getElementById('stage')!;
  const labelsEl = document.getElementById('labels')!;
  const finePointer = matchMedia('(pointer: fine)').matches;

  /* ------------------------------ Device tier ------------------------------ */
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory || 4;
  const small = Math.min(screen.width, screen.height) < 600;
  let tier: 'low' | 'mid' | 'high' = cores <= 4 || mem <= 3 ? 'low' : small || cores <= 6 ? 'mid' : 'high';
  if (params.get('tier')) tier = params.get('tier') as typeof tier;
  if (shot) tier = 'high';
  const lowEnd = tier === 'low';
  const dprCap = shot ? 1 : tier === 'high' ? 1.75 : tier === 'mid' ? 1.5 : 1.25;
  let dpr = Math.min(devicePixelRatio || 1, dprCap);

  /* ------------------------------ Renderer ------------------------------ */
  const renderer = new THREE.WebGLRenderer({ antialias: tier !== 'low', powerPreference: 'high-performance', preserveDrawingBuffer: !!shot });
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = !lowEnd;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // shadows are re-baked only when the light moves
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  stage.insertBefore(canvas, labelsEl);

  const scene = new THREE.Scene();
  // a bounded world: the bay, the hillside and the mountains; fog carries it to the horizon
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 6000);
  scene.fog = new THREE.FogExp2(0xe7b392, 0.00038);

  const progress = (p: number) => hooks.onProgress(p);
  progress(0.08);

  /* ------------------------------ Lights, physical sky, sea ------------------------------ */
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = !lowEnd;
  const sm = tier === 'high' ? 4096 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera;
  sc.left = -120; sc.right = 120; sc.top = 120; sc.bottom = -120; sc.near = 10; sc.far = 1100;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  sun.target.position.set(0, PLATEAU, 0);
  scene.add(hemi, sun, sun.target);

  const sky = makeSky();
  scene.add(sky);
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), sky.material);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;
  const bakeEnv = () => {
    const next = pmrem.fromScene(envScene, 0, 0.1, 200);
    scene.environment = next.texture;
    envRT?.dispose();
    envRT = next;
  };

  const texLoader = new THREE.TextureLoader();
  const seaNormal = texLoader.load(import.meta.env.BASE_URL + 'textures/water_nor_512.webp');
  // the sea runs out to the horizon; fog and the backdrop haze band dissolve it into the sky
  const water = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000).rotateX(-Math.PI / 2), makeSea(seaNormal));
  water.name = 'sea';
  scene.add(water);
  await nextFrame();

  /* ------------------------------ Lighting state ------------------------------ */
  // The sunset sun sinks a little as the visitor scrolls through the story.
  const sunsetBase = PRESETS.sunset.sunDir.clone();
  const sunsetAz = Math.atan2(sunsetBase.z, sunsetBase.x);
  const sunsetAt = (prog: number) => {
    const el = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(17, 7, prog));
    return v(Math.cos(el) * Math.cos(sunsetAz), Math.sin(el), Math.cos(el) * Math.sin(sunsetAz));
  };
  // calibration of the physical sky against the scene lights (overridable via ?env=,exp=,sun=,hemi= for tuning)
  const ENV = { env: +(params.get('env') ?? 1), exposure: +(params.get('exp') ?? 1), sun: +(params.get('sun') ?? 1), hemi: +(params.get('hemi') ?? 1) };
  const cur = clonePreset(PRESETS.sunset);
  const light = { t: 1, scrub: 0 };
  let mode: 'day' | 'sunset' = (params.get('mode') as 'day' | 'sunset') || 'sunset';
  light.t = mode === 'sunset' ? 1 : 0;
  let interiorEvening: (t: number) => void = () => {};
  const lampGlowFns: (() => void)[] = [];
  let backdropLight: (t: number, haze: THREE.Color, sunDir: THREE.Vector3) => void = () => {};
  let roadUpdate: (dt: number) => void = () => {};
  const lmMix = { value: 1 };
  const lmScale = { value: +(params.get('lms') || 1.7) };
  const evening = { value: 0 };
  const glassGlow = { value: 0 };
  let lastShadow = 0;
  const applyLight = (force = false) => {
    PRESETS.sunset.sunDir.copy(sunsetAt(light.scrub));
    lerpPreset(cur, PRESETS.day, PRESETS.sunset, light.t);
    sun.position.copy(cur.sunDir).multiplyScalar(600).add(sun.target.position);
    sun.color.copy(cur.sun);
    sun.intensity = cur.sunI * ENV.sun;
    hemi.color.copy(cur.hemiSky);
    hemi.groundColor.copy(cur.hemiGround);
    hemi.intensity = cur.hemiI * ENV.hemi;
    skyUniforms.uTop.value.copy(cur.skyTop);
    skyUniforms.uHorizon.value.copy(cur.skyHorizon);
    skyUniforms.uSunDir.value.copy(cur.sunDir);
    skyUniforms.uSun.value.copy(cur.sun);
    skyUniforms.uGlow.value = cur.glow;
    skyUniforms.uCloud.value = 0.35 + 0.3 * light.t;
    skyUniforms.uDisc.value = 1;
    backdropLight(light.t, cur.fog, cur.sunDir);
    waterUniforms.uDeep.value.copy(cur.deep);
    waterUniforms.uShallow.value.copy(cur.shallow);
    waterUniforms.uSky.value.copy(cur.skyHorizon).lerp(cur.skyTop, 0.45);
    waterUniforms.uSunDir.value.copy(cur.sunDir);
    waterUniforms.uSun.value.copy(cur.sun);
    (scene.fog as THREE.FogExp2).color.copy(cur.fog);
    renderer.toneMappingExposure = cur.exposure * ENV.exposure;
    scene.environmentIntensity = ENV.env * (1 + 0.3 * light.t);
    glassGlow.value = Math.pow(light.t, 2) * (0.6 + light.scrub * 0.9);
    interiorEvening(light.t);
    evening.value = Math.pow(light.t, 1.5) * 0.9;
    lmMix.value = light.t;
    lampGlowFns.forEach((f) => f());
    const now = performance.now();
    if (force || now - lastShadow > 120) { renderer.shadowMap.needsUpdate = true; lastShadow = now; }
  };
  applyLight(true);
  bakeEnv();
  progress(0.2);

  /* ------------------------------ Materials with real textures ------------------------------ */
  const bank = new TextureBank(tier === 'high', Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const mats = makeMaterials();
  triplanar(mats.render, bank.get('stucco'), { scale: 1 / 2.4, mode: 'color', strength: 0.9, normal: 0.55 });
  triplanar(mats.stone, bank.get('paving'), { scale: 1 / 1.6, mode: 'color', strength: 0.8, normal: 0.7 });
  triplanar(mats.path, bank.get('paving'), { scale: 1 / 2.2, mode: 'color', strength: 0.85, normal: 0.7 });
  triplanar(mats.deck, bank.get('deck'), { scale: 1 / 2.0, mode: 'detail', strength: 0.9, normal: 0.8 });
  triplanar(mats.terra, bank.get('clay'), { scale: 1 / 2.0, mode: 'detail', strength: 0.8, normal: 0.6 });
  triplanar(mats.wood, bank.get('oak'), { scale: 1 / 1.4, mode: 'detail', strength: 0.9 });
  triplanar(mats.lawn, bank.get('grass'), { scale: 1 / 2.2, mode: 'detail', strength: 0.95, normal: 0.9 });
  triplanar(mats.asphalt, bank.get('asphalt'), { scale: 1 / 9, mode: 'detail', strength: 0.8 });
  triplanar(mats.roof, bank.get('paving'), { scale: 1 / 3, mode: 'detail', strength: 0.6 });
  triplanar(mats.canvas, bank.get('linen'), { scale: 1 / 0.9, mode: 'detail', strength: 0.7, normal: 0.6 });
  triplanar(mats.white, bank.get('stucco'), { scale: 1 / 1.2, mode: 'detail', strength: 0.35 });
  // residential glazing: clear, slightly blue-neutral, reflective at grazing angles (not polished metal)
  mats.glass.roughness = 0.07;
  mats.glass.metalness = 0.12;
  mats.glass.color.set('#43606b');
  mats.glass.envMapIntensity = 1.5;

  /* ------------------------------ Geometry ------------------------------ */
  const terrain = buildTerrain(lowEnd);
  // distant scenery: layered mountain ridges, far coastline, dusk lights, horizon haze (backdrop.ts)
  const backdrop = buildBackdrop(lowEnd);
  scene.add(backdrop.group);
  backdropLight = (t, haze, sunDir) => backdrop.setLighting(t, haze, sunDir);
  backdropLight(light.t, cur.fog, cur.sunDir);
  terrainTextures(terrain.material as THREE.MeshStandardMaterial, bank.get('hills'), bank.get('sand'), bank.get('rock'), bank.get('ground'));
  scene.add(terrain);
  await nextFrame();
  const B = buildBuildings(mats);
  scene.add(B.group);
  // unit glazing: reflective glass that glows warm from inside as the evening comes on
  const unitGlass = mats.glass.clone();
  // semi-transparent glazing: the furnished rooms behind it (modelled in Blender) read through, with reflections on top
  unitGlass.transparent = true;
  unitGlass.opacity = 0.42;
  unitGlass.depthWrite = false;
  unitGlass.customProgramCacheKey = () => 'unit-glass';
  unitGlass.onBeforeCompile = (s) => {
    s.uniforms.uGlow = glassGlow;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;')
      .replace('#include <color_fragment>', '')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\ntotalEmissiveRadiance += vColor * uGlow;\n#endif');
  };
  B.glazing.material = unitGlass;
  const warm = new THREE.Color('#ffb36a');
  UNITS.forEach((_u, i) => {
    const r = Math.abs(Math.sin(i * 91.7 + 3.1));
    B.glazing.setColorAt(i, r > 0.55 ? warm.clone().multiplyScalar(0.5 + r * 0.9) : new THREE.Color(0, 0, 0));
  });
  B.glazing.instanceColor!.needsUpdate = true;
  // unit overlay rises floor by floor as the visitor scrolls into the picker
  const reveal = { value: 0 };
  const overlayMat = B.overlay.material as THREE.MeshBasicMaterial;
  overlayMat.onBeforeCompile = (s) => {
    s.uniforms.uRevealY = reveal;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vOvY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOvY = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vOvY;\nuniform float uRevealY;')
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nif (vOvY > uRevealY) discard;');
  };
  progress(0.4);
  await nextFrame();
  const site = buildSite(mats, lowEnd);
  scene.add(site.group);
  const parked = site.group.getObjectByName('cars') as THREE.InstancedMesh | undefined;
  const road = buildRoad(mats.asphalt, parked?.geometry ?? null, (parked?.material as THREE.Material) ?? null, lowEnd);
  scene.add(road.group);
  roadUpdate = road.update;
  lampGlowFns.push(() => road.setEvening(evening.value / 0.9));
  // gentle wind in every plant species (tips move more than trunks; gusts vary across the site)
  const windify = (mat: THREE.Material, key: string) => {
    const prev = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => 'veg-wind-' + key;
    mat.onBeforeCompile = (s, r) => {
      prev.call(mat, s, r);
      s.uniforms.uTime = waterUniforms.uTime;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 ip = vec3(0.0);
          #endif
          float hh = max(position.y, 0.0);
          float bend = hh * hh * 0.0028;
          float gust = 0.6 + 0.4 * sin(uTime * 0.35 + ip.x * 0.01);
          transformed.x += (sin(uTime * 1.25 + ip.x * 0.31 + ip.z * 0.17) * bend + sin(uTime * 3.4 + ip.z) * bend * 0.22) * gust;
          transformed.z += cos(uTime * 1.05 + ip.z * 0.27) * bend * 0.55 * gust;`,
        );
    };
    mat.needsUpdate = true;
  };
  const palmsObj = site.group.getObjectByName('palms') as THREE.InstancedMesh;
  site.group.traverse((o) => {
    if (/^(palms|olives|cypress|shrubs-)/.test(o.name)) windify((o as THREE.Mesh).material as THREE.Material, o.name);
  });
  progress(0.55);
  await nextFrame();
  const region = buildRegion(mats, lowEnd);
  scene.add(region.group);
  const rocksObj = region.group.getObjectByName('rocks') as THREE.Mesh | undefined;
  const terraceWalls = region.group.getObjectByName('terrace-walls') as THREE.Mesh | undefined;
  if (terraceWalls) triplanar(terraceWalls.material as THREE.MeshStandardMaterial, bank.get('rock'), { scale: 1 / 2.5, mode: 'detail', strength: 0.9, normal: tier === 'low' ? 0 : 0.8 });
  // olive rows on the hillside terraces (leaf-card olives)
  if (region.grovePts.length) {
    const olivePlant = makeOlive();
    const grove = new THREE.InstancedMesh(olivePlant.geometry, olivePlant.material, region.grovePts.length);
    grove.customDepthMaterial = olivePlant.material.userData.customDepthMaterial as THREE.Material;
    const gm = new THREE.Matrix4(), gq = new THREE.Quaternion();
    region.grovePts.forEach((p, i) => {
      const sc = 0.8 + ((i * 37) % 10) / 25;
      gm.compose(new THREE.Vector3(p.x, heightAt(p.x, p.z) - 0.1, p.z), gq.setFromAxisAngle(v(0, 1, 0), i * 2.1), v(sc, sc, sc));
      grove.setMatrixAt(i, gm);
    });
    grove.name = 'grove-olives';
    grove.castShadow = !lowEnd;
    windify(olivePlant.material, 'grove');
    region.group.add(grove);
  }
  if (rocksObj) triplanar(rocksObj.material as THREE.MeshStandardMaterial, bank.get('rock'), { scale: 1 / 7, mode: 'detail', strength: 0.85, normal: tier === 'low' ? 0 : 0.9 });
  progress(0.65);
  await nextFrame();

  const showSlot = B.slots.find((s) => s.unit.id === SHOW_UNIT_ID)!;
  const interior = buildInterior();
  interior.group.applyMatrix4(showSlot.floor);
  interior.group.position.y += 0.02;
  interior.group.updateMatrixWorld(true);
  scene.add(interior.group);
  const im = interior.materials;
  triplanar(im.wall, bank.get('stucco'), { scale: 1 / 1.6, mode: 'detail', strength: 0.35, normal: 0.25 });
  triplanar(im.oak, bank.get('floor'), { scale: 1 / 1.5, mode: 'color', strength: 0.85, normal: 0.5 });
  triplanar(im.travertine, bank.get('marble'), { scale: 1 / 1.1, mode: 'color', strength: 0.75 });
  triplanar(im.linen, bank.get('linen'), { scale: 1 / 0.45, mode: 'detail', strength: 0.75, normal: 0.7 });
  triplanar(im.terracotta, bank.get('clay'), { scale: 1 / 0.8, mode: 'detail', strength: 0.7, normal: 0.5 });
  triplanar(im.charcoal, bank.get('linen'), { scale: 1 / 0.45, mode: 'detail', strength: 0.6, normal: 0.6 });
  // the interior is shadowed by the building: let the sky bounce light it like a real room
  Object.values(im).forEach((m) => { m.envMapIntensity = 1.7; });
  interiorEvening = (t) => interior.setEvening(t);
  interior.setEvening(light.t);
  progress(0.75);

  /* ------------------------------ Detailed buildings + site from Blender (AO baked) ------------------------------ */
  // Modelled and baked by blender/build_scene.py. Each object carries its own ambient-occlusion map;
  // materials are rebuilt here from the shared textured library so day/sunset lighting stays real-time.
  await loadDevelopment();
  async function loadDevelopment() {
    try {
      const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/libs/meshopt_decoder.module.js'),
      ]);
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const base = import.meta.env.BASE_URL + 'scene/';
      const lmResPre = tier === 'low' ? '512' : '1k';
      // the GLB and every lightmap are awaited before the scene is revealed (no pop-in)
      const [gltf, ...lmTextures] = await Promise.all([
        loader.loadAsync(base + 'development.glb'),
        ...['bld_A', 'bld_B', 'bld_C', 'site'].flatMap((o) => (['sunset', 'day'] as const).map((k) => texLoader.loadAsync(`${base}lm_${o}_${k}_${lmResPre}.webp`))),
      ]);
      const preloaded = new Map<string, THREE.Texture>();
      ['bld_A', 'bld_B', 'bld_C', 'site'].forEach((o, i) => (['sunset', 'day'] as const).forEach((k, j) => preloaded.set(o + k, lmTextures[i * 2 + j] as THREE.Texture)));
      // Cycles-baked sky light + bounce (blender/build_scene.py), one pair per object (sunset / midday).
      // Encoded as rgb = sqrt(irradiance / 2). It replaces the flat ambient term on these surfaces;
      // the sun itself stays real-time so shadows still move with the lighting toggle.
      const lmRes = tier === 'low' ? '512' : '1k';
      const lmCache = new Map<string, THREE.Texture>();
      const lm = (obj: string, sky: 'sunset' | 'day') => {
        const k = obj + sky;
        let t = lmCache.get(k);
        if (!t) {
          t = preloaded.get(k) ?? texLoader.load(`${base}lm_${obj}_${sky}_${lmRes}.webp`);
          t.flipY = false; // glTF UV convention
          t.channel = 0;
          t.colorSpace = THREE.NoColorSpace;
          lmCache.set(k, t);
        }
        return t;
      };
      const bakeLight = (m: THREE.MeshStandardMaterial, obj: string) => {
        const day = lm(obj, 'day');
        m.aoMap = lm(obj, 'sunset'); // also switches on the UV channel varying (vAoMapUv)
        m.aoMapIntensity = 1;
        const prev = m.onBeforeCompile;
        const prevKey = m.customProgramCacheKey.bind(m);
        m.customProgramCacheKey = () => prevKey() + '-lm';
        m.onBeforeCompile = (sh, r) => {
          prev.call(m, sh, r);
          sh.uniforms.uLmDay = { value: day };
          sh.uniforms.uLmMix = lmMix;
          sh.uniforms.uLmScale = lmScale;
          sh.uniforms.uLmDebug = { value: params.get('lmdebug') ? 1 : 0 };
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform sampler2D uLmDay; uniform float uLmMix; uniform float uLmScale; uniform float uLmDebug;')
            .replace(
              '#include <aomap_fragment>',
              `#ifdef USE_AOMAP
                vec3 lmS = texture2D(aoMap, vAoMapUv).rgb; vec3 lmD = texture2D(uLmDay, vAoMapUv).rgb;
                vec3 lmI = mix(lmD * lmD, lmS * lmS, uLmMix) * 2.0 * uLmScale;
                reflectedLight.indirectDiffuse = diffuseColor.rgb * lmI;
                if (uLmDebug > 0.5) { reflectedLight.indirectDiffuse = lmI * 0.25; reflectedLight.directDiffuse = vec3(0.0); reflectedLight.directSpecular = vec3(0.0); reflectedLight.indirectSpecular = vec3(0.0); }
                float lmOcc = clamp(dot(lmI, vec3(0.333)) * 1.6, 0.25, 1.0);
                reflectedLight.indirectSpecular *= lmOcc;
              #endif`,
            );
        };
        m.needsUpdate = true;
      };
      // realistic PBR recipes (macro variation, weathering, roughness variation): src/scene/materials.ts
      const make = (key: string) => makeMaterial(key, bank, tier);
      const lamps: THREE.MeshStandardMaterial[] = [];
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as THREE.Material;
        const key = src.name.split('__')[0];
        // the AO map belongs to the baked object (node name), not to the material
        let owner: THREE.Object3D | null = mesh;
        while (owner && !/^(bld_[A-C]|site)$/.test(owner.name)) owner = owner.parent;
        const obj = owner?.name ?? src.name.split('__')[1] ?? 'site';
        const m = make(key);
        if (!m.transparent && !m.userData.lamp && params.get('lm') !== '0') bakeLight(m, obj);
        if (m.userData.lamp) lamps.push(m);
        mesh.material = m;
        const shadowy = !['glassRail', 'glassClear', 'lamp', 'line'].includes(key);
        mesh.castShadow = shadowy && !lowEnd;
        mesh.receiveShadow = !m.transparent;
      });
      scene.add(gltf.scene);
      B.group.getObjectByName('building-kit')!.visible = false;
      site.group.getObjectByName('site-kit')!.visible = false;
      const lampGlow = () => lamps.forEach((m) => (m.emissiveIntensity = evening.value));
      lampGlowFns.push(lampGlow);
    } catch (err) {
      console.warn('[scene] detailed GLB failed, keeping procedural buildings', err);
    }
  }

  /* Post-processing: none. A bloom pass was removed because on some GPUs one invalid pixel is smeared
     by the blur into large black patches (seen as the sky turning black while scrolling). */
  /* ------------------------------ Camera poses ------------------------------ */
  const slotOf = (id: string) => B.slots.find((s) => s.unit.id === id)!;
  const showFront = showSlot.facade.clone();
  const regSlot = slotOf('B-3.2');
  const regEye = regSlot.facade.clone().addScaledVector(regSlot.normal, 1.0).add(v(0, 0.1, 0));
  const n = showSlot.normal;
  const poses: Record<string, Pose> = {
    hero: { p: v(104, 26, 132), t: v(-18, 14, -6), off: [0, 0], offM: [0.08, 0] },
    location: { p: v(-150, 78, 300), t: v(20, 24, -160), off: [0.14, 0], offM: [0, -0.14] },
    homes: { p: v(-8, 42, 158), t: v(0, 12, -2), fit: 160, off: [-0.17, 0], offM: [0, -0.3] },
    inside: { p: showFront.clone().addScaledVector(n, 24).add(v(-6, 3.5, 0)), t: showFront.clone().add(v(0, -0.4, 0)), off: [0.15, 0], offM: [0, -0.2] },
    pool: { p: v(-36, 20, 60), t: v(2, 6, 17), off: [0.14, 0], offM: [0, -0.18] },
    gardens: { p: v(-30, 14, 72), t: v(-62, 3, 38), off: [-0.14, 0], offM: [0, -0.18] },
    gym: { p: v(57, 12, 49), t: v(36, 2, 36), off: [0.14, 0], offM: [0, -0.18] },
    parking: { p: v(-112, 48, -22), t: v(12, 2, -50), off: [-0.14, 0], offM: [0, -0.18] },
    garage: { p: v(-66, 13, -60), t: v(-34, 2.5, -44), off: [0.14, 0], offM: [0, -0.18] },
    beach: { p: v(30, 14, 110), t: v(0, 7, 60), off: [0, 0], offM: [0, -0.1] },
    // final chapter: a penthouse terrace looking out over the bay at sunset
    register: { p: regEye, t: regEye.clone().add(v(-62, -9, 100)), off: [0, 0], offM: [0, 0] },
  };
  /* Viewpoints around the development (like the zone strip of an aerial sales viewer): fixed drone
     positions the visitor can step between; the camera arcs from one to the next. */
  const STATION_C = v(0, PLATEAU + 7, -8);
  const STATIONS = [
    { id: 'south', th: 0.2 }, { id: 'east', th: Math.PI * 0.52 }, { id: 'north', th: Math.PI * 0.96 }, { id: 'west', th: -Math.PI * 0.5 },
  ];
  STATIONS.forEach((st0) => {
    poses['st-' + st0.id] = { p: fromSph(new THREE.Vector3(), STATION_C, Math.log(150), st0.th, 1.08), t: STATION_C.clone(), fit: 175, off: [-0.17, 0], offM: [0, -0.3] };
  });
  const isMobile = () => innerWidth < 761;
  const fitted = (pose: Pose, out: { p: V3; t: V3 }) => {
    out.t.copy(pose.t);
    out.p.copy(pose.p);
    if (pose.fit) {
      const aspect = innerWidth / innerHeight;
      const hHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect);
      const need = pose.fit / 2 / Math.tan(hHalf);
      const dir = out.p.clone().sub(out.t);
      const d = dir.length();
      out.p.copy(out.t).addScaledVector(dir.normalize(), Math.max(d, Math.min(need, d * 2.4)));
    }
    return out;
  };

  /* ------------------------------ Scroll-driven camera (Lenis + GSAP ScrollTrigger) ------------------------------ */
  let lenis: Lenis | null = null;
  if (!shot) {
    lenis = new Lenis({ lerp: 0.075, wheelMultiplier: 0.8, touchMultiplier: 1.2, anchors: { duration: 2.6, offset: 0 }, prevent: (node) => !!node.closest?.('[data-lenis-prevent]') });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((t) => lenis!.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
    document.documentElement.classList.add('lenis-on');
  }
  const proxy = { tx: 0, ty: 0, tz: 0, lr: 0, th: 0, ph: 1, ox: 0, oy: 0 };
  const poseVals = (name: string, drift = 0) => {
    const pose = poses[name];
    const f = fitted(pose, { p: new THREE.Vector3(), t: new THREE.Vector3() });
    if (drift) {
      // slow cinematic dolly + orbit while the visitor reads the panel
      const off = f.p.clone().sub(f.t);
      off.applyAxisAngle(v(0, 1, 0), 0.07 * drift).multiplyScalar(1 - 0.08 * drift);
      f.p.copy(f.t).add(off);
    }
    const o = (isMobile() ? pose.offM : pose.off) ?? [0, 0];
    const sph = toSph(f.p, f.t);
    return { tx: f.t.x, ty: f.t.y, tz: f.t.z, lr: sph.lr, th: sph.th, ph: sph.ph, ox: o[0], oy: o[1] };
  };
  interface Stop { name: string; el: HTMLElement; top: number; h: number }
  let stops: Stop[] = [];
  let tl: gsap.core.Timeline | null = null;
  let trig: ScrollTrigger | null = null;
  let maxScroll = 1;
  const absTop = (el: HTMLElement) => el.getBoundingClientRect().top + scrollY;
  const secTop = (id: string) => stops.find((s) => s.el.id === id || s.name === id);
  const buildPath = () => {
    tl?.kill();
    trig?.kill();
    const vh = innerHeight;
    maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    stops = Array.from(document.querySelectorAll<HTMLElement>('[data-cam]')).map((el) => ({ name: el.dataset.cam!, el, top: absTop(el), h: el.offsetHeight }));
    Object.assign(proxy, poseVals(stops[0].name));
    tl = gsap.timeline({ paused: true });
    let prevEnd = 0;
    let lastTh = proxy.th; // azimuth unwrapped along the path so every move takes the short way round
    stops.forEach((s, i) => {
      let holdStart = 0;
      if (i > 0) {
        // long, eased transitions that start as the next chapter enters the screen
        const start = Math.max(prevEnd, s.top - vh * 1.1);
        const end = Math.max(start + 1, s.top + vh * 0.05);
        const pv = poseVals(s.name);
        pv.th = lastTh = wrapTo(pv.th, lastTh);
        tl!.to(proxy, { ...pv, duration: end - start, ease: 'sine.inOut' }, start);
        holdStart = end;
      }
      const holdEnd = s.top + s.h - vh;
      if (holdEnd > holdStart + 1) {
        const dv = poseVals(s.name, 1);
        dv.th = lastTh = wrapTo(dv.th, lastTh);
        tl!.to(proxy, { ...dv, duration: holdEnd - holdStart, ease: 'none' }, holdStart);
      }
      prevEnd = Math.max(holdEnd, holdStart);
    });
    tl.set({}, {}, maxScroll);
    trig = ScrollTrigger.create({ start: 0, end: maxScroll, scrub: SCRUB, animation: tl });
  };

  /* Chapter panels are revealed in place by main.ts (no scroll-in); only the hero copy animates here. */
  if (!shot) gsap.from('.hero-inner > *', { y: 30, opacity: 0, duration: 1.8, ease: 'expo.out', stagger: 0.1, delay: 0.2 });

  /* ------------------------------ Overrides: unit focus & interior ------------------------------ */
  const ov = { blend: 0, p: new THREE.Vector3(), t: new THREE.Vector3() };
  let camMode: 'scroll' | 'unit' | 'interior' = 'scroll';
  let selected = -1;
  let hovered = -1;
  let filter = 'all';
  let bfilter = 'all';
  let station = -1;
  const look = { yaw: 0, pitch: 0, gy: 0, gp: 0, sy: 0, sp: 0 };
  const roomById = (id: RoomId) => interior.rooms.find((r) => r.id === id)!;
  const toWorld = (p: V3) => interior.group.localToWorld(p.clone());
  const sp = new THREE.Vector3(), st = new THREE.Vector3();

  let flyTween: gsap.core.Tween | null = null;
  const flyTo = (p: V3, t: V3, dur = DUR_FLY, arc = true) => {
    if (ov.blend < 0.01) {
      ov.p.copy(camera.position);
      ov.t.copy(st);
    }
    const p0 = ov.p.clone(), t0 = ov.t.clone();
    const a = toSph(p0, t0), b = toSph(p, t);
    b.th = wrapTo(b.th, a.th);
    const travel = t0.distanceTo(t) + Math.abs(Math.exp(a.lr) - Math.exp(b.lr)) + Math.abs(b.th - a.th) * Math.exp(a.lr);
    const lift = Math.min(0.28, travel / 600); // longer moves rise a little mid-flight
    const k = { u: 0 };
    flyTween?.kill();
    flyTween = gsap.to(k, {
      u: 1, duration: dur, ease: EASE_FLY,
      onUpdate: () => {
        const u = k.u;
        ov.t.lerpVectors(t0, t, u);
        if (!arc) { ov.p.lerpVectors(p0, p, u); return; }
        const bump = Math.sin(Math.PI * u) * lift;
        fromSph(ov.p, ov.t, a.lr + (b.lr - a.lr) * u + bump, a.th + (b.th - a.th) * u, Math.max(0.12, a.ph + (b.ph - a.ph) * u - bump * 0.35));
      },
    });
    gsap.to(ov, { blend: 1, duration: dur * 0.75, ease: 'sine.inOut', overwrite: true });
  };
  const release = (dur = 2.4) => gsap.to(ov, { blend: 0, duration: dur, ease: 'sine.inOut', overwrite: true });

  const recolor = () => {
    UNITS.forEach((u, i) => {
      const match = (filter === 'all' || String(u.type.beds) === filter) && (bfilter === 'all' || u.building === bfilter);
      const c = (match ? STATUS_COLOR[u.status] : STATUS_COLOR.muted).clone();
      if (i === hovered && match) c.lerp(new THREE.Color('#ffffff'), 0.35);
      if (i === selected) c.lerp(new THREE.Color('#ffffff'), 0.5);
      B.overlay.setColorAt(i, c);
    });
    B.overlay.instanceColor!.needsUpdate = true;
  };

  const focusUnit = (id: string | null) => {
    if (!id) {
      selected = -1;
      recolor();
      if (camMode === 'unit') {
        // back to the viewpoint the visitor chose, or back to the scroll path
        if (station >= 0) goStation(station); else { camMode = 'scroll'; release(); }
      }
      return;
    }
    const s = slotOf(id);
    selected = s.unit.index;
    recolor();
    if (camMode === 'interior') exitInterior(false);
    camMode = 'unit';
    const dist = isMobile() ? 52 : 42;
    const side = new THREE.Vector3(-s.normal.z, 0, s.normal.x);
    const p = s.facade.clone().addScaledVector(s.normal, dist).addScaledVector(side, isMobile() ? 0 : -9).add(v(0, 5, 0));
    const t = s.facade.clone().addScaledVector(side, isMobile() ? 0 : -6).add(v(0, isMobile() ? -5 : 0, 0));
    flyTo(p, t);
  };

  const goStation = (i: number) => {
    if (camMode === 'interior') exitInterior(false);
    station = (i + STATIONS.length) % STATIONS.length;
    camMode = 'unit';
    const f = fitted(poses['st-' + STATIONS[station].id], { p: new THREE.Vector3(), t: new THREE.Vector3() });
    flyTo(f.p, f.t, DUR_FLY + 0.4);
    hooks.onStation?.(station);
  };

  let orientationOn = false;
  let gyroBase: { a: number; b: number } | null = null;
  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null) return;
    if (!gyroBase) gyroBase = { a: e.alpha, b: e.beta };
    let da = e.alpha - gyroBase.a;
    if (da > 180) da -= 360;
    if (da < -180) da += 360;
    look.gy = THREE.MathUtils.degToRad(da) * 0.9;
    look.gp = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(e.beta - gyroBase.b) * 0.6, -0.6, 0.6);
  };
  const enableGyro = async () => {
    if (orientationOn || !('DeviceOrientationEvent' in window) || !matchMedia('(pointer: coarse)').matches) return;
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    try {
      if (DOE.requestPermission && (await DOE.requestPermission()) !== 'granted') return;
      addEventListener('deviceorientation', onOrient);
      orientationOn = true;
    } catch { /* permission refused: drag still works */ }
  };

  const goRoom = (id: RoomId, dur = 2.6) => {
    const r = roomById(id);
    gsap.to(look, { yaw: 0, pitch: 0, duration: dur * 0.6, ease: 'sine.inOut', overwrite: true });
    gyroBase = null;
    flyTo(toWorld(r.eye), toWorld(r.lookAt), dur, false);
    hotspots.forEach((h) => (h.hidden = h.dataset.room === id));
  };
  const enterInterior = () => {
    if (camMode === 'unit') { selected = -1; recolor(); hooks.onUnitPicked(null); }
    camMode = 'interior';
    enableGyro();
    hooks.onInterior(true);
    goRoom('living', 3.4);
  };
  const exitInterior = (releaseCam = true) => {
    if (camMode !== 'interior') return;
    camMode = 'scroll';
    hooks.onInterior(false);
    hotspots.forEach((h) => (h.hidden = true));
    if (releaseCam) release(2.6);
  };

  /* ------------------------------ Labels & hotspots (DOM) ------------------------------ */
  const labels = region.landmarks.map((l, i) => {
    const el = document.createElement('div');
    el.className = 'lbl' + (l.home ? ' home' : '');
    el.innerHTML = `<div class="lbl-card"><b>${l.title}</b><span>${l.time}</span></div>`;
    labelsEl.appendChild(el);
    return { l, el, i };
  });
  const hotspots = interior.rooms.map((r) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hotspot';
    b.dataset.room = r.id;
    b.textContent = r.label;
    b.hidden = true;
    b.tabIndex = -1; // the panel's room buttons are the keyboard path
    b.addEventListener('click', () => goRoom(r.id));
    labelsEl.appendChild(b);
    return b;
  });
  const tip = document.createElement('div');
  tip.className = 'lbl';
  labelsEl.appendChild(tip);

  const _proj = new THREE.Vector3();
  const place = (el: HTMLElement, pos: V3, on: boolean) => {
    _proj.copy(pos).project(camera);
    const vis = on && _proj.z < 1 && Math.abs(_proj.x) < 1.1 && Math.abs(_proj.y) < 1.1;
    el.classList.toggle('on', vis);
    if (vis) el.style.transform = `translate(${((_proj.x + 1) / 2) * innerWidth}px, ${((1 - _proj.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
  };

  /* ------------------------------ Interactive scene: 3D pins, building hover, explore mode ------------------------------ */
  const Y0 = PLATEAU;
  const hotspotsData: Hotspot[] = [
    ...BUILDINGS.map((b): Hotspot => {
      const homes = UNITS.filter((u) => u.building === b.id);
      const avail = homes.filter((u) => u.status === 'available').length;
      return { id: 'bld-' + b.id, title: b.name, subtitle: `${avail} of ${homes.length} homes available`, position: v(b.x, Y0 + PLINTH + b.floors * FLOOR_H + 4.5, b.z), kind: 'building' };
    }),
    { id: 'pool', title: 'Pool & sun deck', subtitle: '25 m · facing the sea', position: v(0, Y0 + 3, 20), kind: 'amenity' },
    { id: 'gardens', title: 'Gardens', subtitle: 'Olives, lavender, palms', position: v(-48, Y0 + 4, 38), kind: 'amenity' },
    { id: 'gym', title: 'Gym pavilion', subtitle: 'Opens onto the garden', position: v(36, Y0 + 6, 36), kind: 'amenity' },
    { id: 'beach', title: 'Beach gate', subtitle: '3 min to the sand', position: v(0, Y0 + 4, 66), kind: 'amenity' },
    { id: 'parking', title: 'Solar car park', subtitle: '40 spaces · EV charging', position: v(10, Y0 + 6, -48), kind: 'parking' },
    { id: 'garage', title: 'Private garage', subtitle: 'Underground · lift to every floor', position: v(-36, Y0 + 5, -42), kind: 'parking' },
  ];
  // per building: an oriented outline (accent) for hover/selection + an AABB for picking
  const buildingHits: BuildingHit[] = [];
  const outlines = new Map<string, THREE.LineSegments>();
  const outlineMat = new THREE.LineBasicMaterial({ color: '#d9774a', transparent: true, opacity: 0.95, depthTest: false });
  for (const b of BUILDINGS) {
    const W = b.cols * UNIT_W;
    const H = PLINTH + b.floors * FLOOR_H + 1.4;
    const D = BUILDING_D + TERRACE_D + 1.2;
    const box = new THREE.BoxGeometry(W + 1.6, H, D);
    const line = new THREE.LineSegments(new THREE.EdgesGeometry(box), outlineMat);
    line.position.set(b.x, PLATEAU + H / 2, b.z + TERRACE_D / 2);
    line.rotation.y = b.rotY;
    line.visible = false;
    line.renderOrder = 20;
    scene.add(line);
    line.updateMatrixWorld(true);
    outlines.set('bld-' + b.id, line);
    const homes = UNITS.filter((u) => u.building === b.id);
    const avail = homes.filter((u) => u.status === 'available').length;
    buildingHits.push({ id: 'bld-' + b.id, name: b.name, meta: `${homes.length} homes · ${avail} available`, box: new THREE.Box3().setFromObject(line) });
  }
  let hoverBuilding: string | null = null;
  let selectedBuilding: string | null = null;
  const refreshOutlines = () => outlines.forEach((l, id) => (l.visible = id === hoverBuilding || id === selectedBuilding));
  const buildingPose = (id: string) => {
    const b = BUILDINGS.find((x) => 'bld-' + x.id === id)!;
    const n = v(Math.sin(b.rotY), 0, Math.cos(b.rotY));
    const c = v(b.x, PLATEAU + 9, b.z);
    return { p: c.clone().addScaledVector(n, isMobile() ? 92 : 70).add(v(isMobile() ? 0 : 14, 14, 0)), t: c.clone().add(v(0, 2, 0)) };
  };
  let poi: string | null = null;
  const openPoi = (id: string) => {
    if (active === 'homes' && id.startsWith('bld-') && !interact.explore.active) {
      bfilter = id.slice(4);
      recolor();
      hooks.onBuildingFilter?.(bfilter);
      selectedBuilding = id;
      refreshOutlines();
      camMode = 'unit';
      const bp = buildingPose(id);
      flyTo(bp.p, bp.t);
      return;
    }
    if (interact.explore.active) interact.explore.exit();
    if (camMode === 'interior') exitInterior(false);
    poi = id;
    camMode = 'unit';
    interact.setActive(id);
    if (id.startsWith('bld-')) {
      selectedBuilding = id;
      refreshOutlines();
      const bp = buildingPose(id);
      flyTo(bp.p, bp.t);
    } else {
      const f = fitted(poses[id] ?? poses.pool, { p: new THREE.Vector3(), t: new THREE.Vector3() });
      flyTo(f.p, f.t);
    }
    hooks.onInfo?.(id);
  };
  const closePoi = (releaseCam = true) => {
    if (!poi) return;
    poi = null;
    selectedBuilding = null;
    refreshOutlines();
    interact.setActive(null);
    hooks.onInfo?.(null);
    if (releaseCam && camMode === 'unit') { camMode = 'scroll'; release(); }
  };
  const interact = createInteract({
    camera,
    dom: canvas,
    layer: labelsEl,
    hotspots: hotspotsData,
    buildings: buildingHits,
    onHotspot: (id) => openPoi(id),
    onBuilding: (id) => openPoi(id),
    onBuildingHover: (id) => { hoverBuilding = id; refreshOutlines(); },
    onExploreChange: (on) => {
      if (on) { lenis?.stop(); } else { lenis?.start(); }
      hooks.onExplore?.(on);
    },
  });
  const exploreCam = { p: new THREE.Vector3(), t: new THREE.Vector3() };
  const setExplore = (on: boolean) => {
    if (on && !interact.explore.active) {
      closePoi(false);
      if (camMode === 'interior') exitInterior(false);
      camMode = 'scroll';
      ov.blend = 0;
      interact.explore.enter(v(0, PLATEAU + 8, -8), camera.position.clone());
    } else if (!on && interact.explore.active) {
      interact.explore.exit();
    }
  };

  /* ------------------------------ Pointer: picking, look-around, parallax ------------------------------ */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  let active = 'hero';
  let pickable = false;
  let down: { x: number; y: number; t: number } | null = null;
  let dragging = false;
  const pickAt = (cx: number, cy: number) => {
    ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    // only units that are visible (bedroom filter) and already revealed (floor-by-floor fill) are pickable
    for (const hit of ray.intersectObject(B.overlay, false)) {
      const i = hit.instanceId ?? -1;
      if (i < 0) continue;
      const u = UNITS[i];
      if (filter !== 'all' && String(u.type.beds) !== filter) continue;
      if (bfilter !== 'all' && u.building !== bfilter) continue;
      if (B.slots[i].facade.y - FLOOR_H / 2 > reveal.value) continue;
      return i;
    }
    return -1;
  };
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    mouse.x = (e.clientX / innerWidth) * 2 - 1;
    mouse.y = (e.clientY / innerHeight) * 2 - 1;
  }, { passive: true });
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    dragging = camMode === 'interior';
    if (dragging) canvas.style.cursor = 'grabbing';
  });
  addEventListener('pointerup', (e) => {
    if (down && camMode === 'interior') { dragging = false; canvas.style.cursor = 'grab'; }
    if (down && pickable && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8 && performance.now() - down.t < 600) {
      const i = pickAt(e.clientX, e.clientY);
      if (i >= 0) {
        const id = UNITS[i].id;
        focusUnit(id);
        hooks.onUnitPicked(id);
      }
    }
    down = null;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (dragging && down) {
      // inertial look-around: drag sets a target, the camera eases towards it
      look.yaw += e.movementX * 0.0042 * (e.pointerType === 'touch' ? 1.4 : 1);
      if (e.pointerType !== 'touch') look.pitch = THREE.MathUtils.clamp(look.pitch + e.movementY * 0.0028, -0.7, 0.7);
      return;
    }
    if (camMode === 'interior') canvas.style.cursor = 'grab';
    if (!pickable || e.pointerType === 'touch') return;
    const i = pickAt(e.clientX, e.clientY);
    if (i !== hovered) {
      hovered = i;
      canvas.style.cursor = i >= 0 ? 'pointer' : '';
      recolor();
      if (i >= 0) {
        const u = UNITS[i];
        tip.innerHTML = `<div class="lbl-card"><b>${u.id}</b><span>${STATUS_LABEL[u.status]}${u.status === 'sold' ? '' : ' · ' + fmtPrice(u.price)}</span></div>`;
      }
    }
  });
  canvas.addEventListener('pointerleave', () => {
    if (hovered >= 0) { hovered = -1; recolor(); canvas.style.cursor = ''; }
  });


  /* ------------------------------ GLB models (Meshy) replacing procedural props ------------------------------ */
  const specs: PropSpec[] = [
    { file: 'palm.glb', hide: [palmsObj], slots: site.palmSlots, fit: { height: 9 } },
    { file: 'olive-tree.glb', hide: [site.group.getObjectByName('olives')], slots: site.slots.olives, fit: { height: 4.2 } },
    { file: 'cypress.glb', hide: [site.group.getObjectByName('cypress')], slots: site.slots.cypress, fit: { height: 9.5 } },
    { file: 'sun-lounger.glb', hide: [site.group.getObjectByName('loungers')], slots: site.slots.loungers, fit: { length: 2.0 } },
    { file: 'parasol.glb', hide: [site.group.getObjectByName('parasols')], slots: site.slots.parasols, fit: { height: 2.9 } },
    { file: 'yacht.glb', hide: [region.boats], slots: region.boatSlots, fit: { length: 14 }, shadows: false },
  ];
  const carFiles = ['car-hatchback.glb', 'car-suv.glb', 'car-sedan.glb'].filter((f) => availableModels.has(f));
  carFiles.forEach((file, k) => {
    specs.push({ file, hide: [site.group.getObjectByName('cars')], slots: site.slots.cars.filter((_, i) => i % carFiles.length === k), fit: { length: 4.5 } });
  });
  const byFile = new Map<string, PropSpec>();
  for (const f of interior.furniture) {
    if (!f.file) continue;
    let s = byFile.get(f.file);
    if (!s) byFile.set(f.file, (s = { file: f.file, hide: [], slots: [], fit: { box: f.size.clone() }, parent: interior.group, shadows: false }));
    s.hide.push(f.object);
    s.slots.push(new THREE.Matrix4().compose(f.position, new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), f.rotationY), v(1, 1, 1)));
  }
  specs.push(...byFile.values());

  /* ------------------------------ Render loop ------------------------------ */
  const clock = new THREE.Timer();
  let running = false;
  let covered = false;
  let raf = 0;
  const viewOff = { x: 0, y: 0 };
  let frameAvg = 16;
  let frames = 0;
  const lookDir = new THREE.Vector3();
  let lastYaw = 99;
  const tgt = new THREE.Vector3();
  const right = new THREE.Vector3();
  const upv = new THREE.Vector3();
  const showOverlay = { o: 0 };
  let fov = 40;
  let labelsOn = 0;
  let lastScrub = -1;

  const sectionAt = (y: number) => {
    let name = stops[0]?.name ?? 'hero';
    for (const s of stops) if (y >= s.top - innerHeight * 0.5) name = s.name;
    if (stops.length && y > stops[stops.length - 1].top + stops[stops.length - 1].h - innerHeight * 0.5) name = 'gallery';
    return name;
  };

  const onSection = (name: string, prev: string) => {
    if (poi && !interact.explore.active) closePoi();
    if (prev === 'homes') {
      station = -1;
      hooks.onStation?.(-1);
      selectedBuilding = null;
      refreshOutlines();
      if (camMode === 'unit') { focusUnit(null); hooks.onUnitPicked(null); }
    }
    hooks.onChapter?.(name);
    if (prev === 'inside' && camMode === 'interior') exitInterior();
    if (name === 'register' && mode === 'day' && !shot) setLighting('sunset');
  };

  const tick = () => {
    raf = requestAnimationFrame(tick);
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    if (covered) return;
    const t0 = performance.now();
    waterUniforms.uTime.value += dt;
    roadUpdate(dt);
    skyUniforms.uTime.value += dt;
    sky.position.copy(camera.position);
    const y = scrollY;
    const vh = innerHeight;

    const name = shot ? shot : sectionAt(y);
    if (name !== active) { const prev = active; active = name; onSection(name, prev); }

    // the evening deepens as you scroll (sunset mode)
    const prog = shot ? 0 : clamp01(y / maxScroll);
    light.scrub += (prog - light.scrub) * 0.05;
    if (Math.abs(light.scrub - lastScrub) > 0.0015 && light.t > 0.01) {
      lastScrub = light.scrub;
      applyLight();
    }

    // scroll pose + overrides
    st.set(proxy.tx, proxy.ty, proxy.tz);
    fromSph(sp, st, proxy.lr, proxy.th, proxy.ph);
    camera.position.copy(sp).lerp(ov.p, ov.blend);
    tgt.copy(st).lerp(ov.t, ov.blend);
    const exploring = interact.explore.active;
    if (exploring) {
      interact.explore.pose(exploreCam.p, exploreCam.t);
      camera.position.copy(exploreCam.p);
      tgt.copy(exploreCam.t);
    } else if (camMode === 'interior' && ov.blend > 0.98) {
      look.sy += (look.yaw + look.gy - look.sy) * 0.08;
      look.sp += (look.pitch + look.gp - look.sp) * 0.08;
      lookDir.copy(ov.t).sub(ov.p).normalize();
      lookDir.applyAxisAngle(v(0, 1, 0), -look.sy);
      right.crossVectors(lookDir, v(0, 1, 0)).normalize();
      lookDir.applyAxisAngle(right, -look.sp);
      tgt.copy(camera.position).addScaledVector(lookDir, 5);
    } else if (finePointer && !shot && !exploring) {
      // mouse parallax: the camera drifts gently towards the cursor
      mouse.sx += (mouse.x - mouse.sx) * 0.035;
      mouse.sy += (mouse.y - mouse.sy) * 0.035;
      const dist = camera.position.distanceTo(tgt);
      lookDir.copy(tgt).sub(camera.position).normalize();
      right.crossVectors(lookDir, v(0, 1, 0)).normalize();
      upv.crossVectors(right, lookDir).normalize();
      const k = dist * 0.028 * (camMode === 'unit' ? 0.5 : 1);
      camera.position.addScaledVector(right, mouse.sx * k).addScaledVector(upv, -mouse.sy * k * 0.55);
      tgt.addScaledVector(right, mouse.sx * k * 0.25).addScaledVector(upv, -mouse.sy * k * 0.12);
    }
    camera.lookAt(tgt);
    // compass: 0 when looking north (-Z), positive when turning east
    const yaw = Math.atan2(tgt.x - camera.position.x, -(tgt.z - camera.position.z));
    if (Math.abs(yaw - lastYaw) > 0.003) { lastYaw = yaw; hooks.onHeading?.(yaw); }

    // a wider lens indoors (~28 mm) so rooms read at their real proportions
    const baseFov = camMode === 'interior' ? 40 + 16 * ov.blend : 40;
    fov += (baseFov - fov) * 0.06;
    const near = camera.position.y > 600 ? 8 : ov.blend > 0.5 && camMode === 'interior' ? 0.08 : 0.5;
    if (camera.near !== near || Math.abs(camera.fov - fov) > 0.01) { camera.near = near; camera.fov = fov; camera.updateProjectionMatrix(); }

    // framing offset so the subject sits beside (desktop) or above (mobile) the text panel
    const inInterior = camMode === 'interior' ? 1 : 0;
    const tx = exploring ? 0 : proxy.ox * (1 - ov.blend * (inInterior ? 1 : 0.4));
    const ty = exploring ? 0 : proxy.oy * (1 - ov.blend * (inInterior ? 1 : 0.2));
    viewOff.x += (tx - viewOff.x) * 0.05;
    viewOff.y += (ty - viewOff.y) * 0.05;
    camera.setViewOffset(innerWidth, innerHeight, -viewOff.x * innerWidth, -viewOff.y * innerHeight, innerWidth, innerHeight);


    // homes: overlay rises floor by floor with the scroll
    const homes = secTop('homes');
    const r = homes ? clamp01((y - homes.top + vh * 0.75) / (vh * 1.1)) : 0;
    const wantOverlay = active === 'homes' || shot === 'homes' ? 1 : 0;
    showOverlay.o += (wantOverlay - showOverlay.o) * 0.06;
    reveal.value = PLATEAU + (shot ? 1 : r) * (PLINTH + 4 * FLOOR_H + 1.5) - 0.2;
    overlayMat.opacity = showOverlay.o * 0.6;
    B.overlay.visible = showOverlay.o > 0.01;
    pickable = active === 'homes' && showOverlay.o > 0.5 && !exploring;

    // setting: labels appear one by one as you scroll through the chapter
    const loc = secTop('location');
    const lp = loc ? clamp01((y - loc.top + vh * 0.6) / (vh * 1.0)) : 0;
    labelsOn += ((active === 'location' ? 1 : 0) - labelsOn) * 0.06;
    for (const { l, el, i } of labels) place(el, l.pos, labelsOn > 0.5 && (l.home || lp > 0.12 + i * 0.14));
    if (camMode === 'interior' && ov.blend > 0.9) hotspots.forEach((h) => !h.hidden && place(h, toWorld(roomById(h.dataset.room as RoomId).hotspot), true));
    else hotspots.forEach((h) => h.classList.remove('on'));
    place(tip, hovered >= 0 ? B.slots[hovered].facade.clone().add(v(0, 2.2, 0)) : camera.position, hovered >= 0 && pickable);

    // the scene is the interface: pins on amenities/parking/buildings, building hover outside the picker
    const pinSections = ['location', 'pool', 'gardens', 'gym', 'parking', 'garage', 'homes']; // hero stays clean for the headline
    interact.update(dt, {
      showPins: !shot && (exploring || (pinSections.includes(active) && camMode !== 'interior' && !(active === 'homes' && selected >= 0))),
      pickBuildings: !shot && (exploring || active === 'hero' || active === 'location'),
      kinds: exploring ? undefined : active === 'homes' ? ['building'] : active === 'hero' || active === 'location' ? ['building', 'parking', 'amenity'] : ['amenity', 'parking'],
    });

    renderer.render(scene, camera);

    // adaptive resolution: if frames are slow, drop the pixel ratio a step
    frameAvg = frameAvg * 0.95 + (performance.now() - t0 + dt * 1000) * 0.5 * 0.05;
    if (++frames % 90 === 0 && frameAvg > 30 && dpr > 1) {
      dpr = Math.max(1, dpr - 0.25);
      renderer.setPixelRatio(dpr);
    }
  };
  const start = () => {
    if (running) return;
    running = true;
    clock.update();
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    running = false;
    cancelAnimationFrame(raf);
  };
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  // the gallery and footer are opaque: stop rendering once they cover the screen
  const gallery = document.getElementById('gallery');
  if (gallery)
    new IntersectionObserver(([e]) => { covered = e.boundingClientRect.top <= 0; }, { threshold: [0, 0.01, 0.99, 1], rootMargin: '0px 0px -99% 0px' }).observe(gallery);

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  ScrollTrigger.addEventListener('refresh', () => {
    // rebuild only when the layout actually changed (refresh fires on resize)
    const sig = document.documentElement.scrollHeight + 'x' + innerHeight + 'x' + innerWidth;
    if (sig !== lastSig) { lastSig = sig; buildPath(); }
  });
  let lastSig = '';

  /* ------------------------------ Lighting toggle ------------------------------ */
  const setLighting = (m: 'day' | 'sunset') => {
    mode = m;
    hooks.onLighting(m);
    gsap.to(light, {
      t: m === 'sunset' ? 1 : 0,
      duration: 4.2,
      ease: 'sine.inOut',
      overwrite: true,
      onUpdate: () => applyLight(),
      onComplete: () => { applyLight(true); bakeEnv(); },
    });
  };

  /* ------------------------------ Warm up & go ------------------------------ */
  buildPath();
  lastSig = document.documentElement.scrollHeight + 'x' + innerHeight + 'x' + innerWidth;
  if (shot) {
    const s = poseVals(poses[shot] ? shot : 'hero');
    Object.assign(proxy, s);
    ScrollTrigger.getAll().forEach((t) => t.disable(false));
  }
  progress(0.85);
  await renderer.compileAsync(scene, camera);
  progress(1);
  start();
  await nextFrame();
  await nextFrame();
  stage.classList.add('is-live');
  hooks.onLighting(mode);
  // models stream in after the scene is live, one at a time
  const modelsDone = loadProps(scene, specs, () => { renderer.shadowMap.needsUpdate = true; });

  const api: WorldApi = {
    focusUnit,
    setFilter: (b, bld) => { filter = b; bfilter = bld; recolor(); },
    station: (i) => goStation(i),
    enterInterior,
    exitInterior: () => exitInterior(),
    goRoom: (id) => { if (camMode !== 'interior') enterInterior(); goRoom(id as RoomId); },
    setLighting,
    explore: setExplore,
    openPoi: (id) => openPoi(id),
    closePoi: () => closePoi(),
  };

  // Debug / capture hooks used to render the gallery stills from this very scene.
  const w = window as unknown as Record<string, unknown>;
  w.__world = {
    pose(name: string) { const s = poseVals(name); s.ox = 0; s.oy = 0; camMode = 'scroll'; Object.assign(proxy, s); ov.blend = 0; },
    set(p: number[], t: number[]) { camMode = 'scroll'; const sph = toSph(v(p[0], p[1], p[2]), v(t[0], t[1], t[2])); Object.assign(proxy, { tx: t[0], ty: t[1], tz: t[2], ...sph, ox: 0, oy: 0 }); ov.blend = 0; },
    room(id: RoomId) { camMode = 'interior'; const r = roomById(id); ov.p.copy(toWorld(r.eye)); ov.t.copy(toWorld(r.lookAt)); ov.blend = 1; look.yaw = look.pitch = look.sy = look.sp = 0; },
    light(m: 'day' | 'sunset', scrub = 0) { mode = m; light.t = m === 'sunset' ? 1 : 0; light.scrub = scrub; applyLight(true); bakeEnv(); },
    capture(type = 'image/webp', q = 0.82) { renderer.render(scene, camera); return canvas.toDataURL(type, q); },
    info() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, tier, dpr, models: [...availableModels] }; },
    models: modelsDone,
  };
  if (shot) {
    await modelsDone;
    w.__shotReady = true;
  }
  return api;
}
