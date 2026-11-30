import * as THREE from 'three';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { AppHooks, WorldApi } from '../main';
import { UNITS, SHOW_UNIT_ID, STATUS_LABEL, fmtPrice } from '../data/units';
import {
  PRESETS, clonePreset, lerpPreset, skyUniforms, waterUniforms,
  buildTerrain, makeSkyMaterial, makeWaterMaterial, PLATEAU,
} from './env';
import { makeMaterials, nextFrame } from './kit';
import { buildBuildings, STATUS_COLOR } from './buildings';
import { buildSite } from './site';
import { buildRegion } from './region';
import { buildInterior, type RoomId } from './interior';
import { loadGlbSlots } from './glb';

gsap.registerPlugin(ScrollTrigger);

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
interface Pose { p: V3; t: V3; fit?: number; off?: [number, number]; offM?: [number, number] }

export async function startWorld(hooks: AppHooks): Promise<WorldApi> {
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  const stage = document.getElementById('stage')!;
  const labelsEl = document.getElementById('labels')!;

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
  renderer.shadowMap.autoUpdate = false; // static scene: shadows are re-baked only when the light changes
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  stage.insertBefore(canvas, labelsEl);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 16000);
  scene.fog = new THREE.FogExp2(0xe7b392, 0.000105);

  const progress = (p: number) => hooks.onProgress(p);
  progress(0.1);

  /* ------------------------------ Lights & sky ------------------------------ */
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = !lowEnd;
  sun.shadow.mapSize.set(tier === 'high' ? 2048 : 1024, tier === 'high' ? 2048 : 1024);
  const sc = sun.shadow.camera;
  sc.left = -125; sc.right = 125; sc.top = 125; sc.bottom = -125; sc.near = 10; sc.far = 1100;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  sun.target.position.set(0, PLATEAU, 0);
  scene.add(hemi, sun, sun.target);

  const skyMat = makeSkyMaterial();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;
  const bakeEnv = () => {
    const next = pmrem.fromScene(envScene, 0, 0.1, 100);
    scene.environment = next.texture;
    envRT?.dispose();
    envRT = next;
  };

  const water = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2), makeWaterMaterial());
  water.position.set(700, 0, 0);
  water.name = 'sea';
  scene.add(water);
  await nextFrame();

  /* ------------------------------ Lighting state ------------------------------ */
  const cur = clonePreset(PRESETS.sunset);
  const light = { t: 1 };
  let mode: 'day' | 'sunset' = (params.get('mode') as 'day' | 'sunset') || 'sunset';
  light.t = mode === 'sunset' ? 1 : 0;
  let interiorEvening: (t: number) => void = () => {};
  const applyLight = () => {
    lerpPreset(cur, PRESETS.day, PRESETS.sunset, light.t);
    sun.position.copy(cur.sunDir).multiplyScalar(600).add(sun.target.position);
    sun.color.copy(cur.sun);
    sun.intensity = cur.sunI;
    hemi.color.copy(cur.hemiSky);
    hemi.groundColor.copy(cur.hemiGround);
    hemi.intensity = cur.hemiI;
    skyUniforms.uTop.value.copy(cur.skyTop);
    skyUniforms.uHorizon.value.copy(cur.skyHorizon);
    skyUniforms.uSunDir.value.copy(cur.sunDir);
    skyUniforms.uSun.value.copy(cur.sun);
    skyUniforms.uGlow.value = cur.glow;
    waterUniforms.uDeep.value.copy(cur.deep);
    waterUniforms.uShallow.value.copy(cur.shallow);
    waterUniforms.uSky.value.copy(cur.skyHorizon).lerp(cur.skyTop, 0.45);
    waterUniforms.uSunDir.value.copy(cur.sunDir);
    waterUniforms.uSun.value.copy(cur.sun);
    (scene.fog as THREE.FogExp2).color.copy(cur.fog);
    renderer.toneMappingExposure = cur.exposure;
    interiorEvening(light.t);
    renderer.shadowMap.needsUpdate = true;
  };
  applyLight();
  bakeEnv();
  progress(0.25);

  /* ------------------------------ Geometry ------------------------------ */
  const mats = makeMaterials();
  scene.add(buildTerrain(lowEnd));
  await nextFrame();
  const B = buildBuildings(mats);
  scene.add(B.group);
  progress(0.4);
  await nextFrame();
  const site = buildSite(mats, lowEnd);
  scene.add(site.group);
  progress(0.55);
  await nextFrame();
  const region = buildRegion(mats, lowEnd);
  scene.add(region.group);
  progress(0.65);
  await nextFrame();

  const showSlot = B.slots.find((s) => s.unit.id === SHOW_UNIT_ID)!;
  const interior = buildInterior();
  interior.group.applyMatrix4(showSlot.floor);
  interior.group.position.y += 0.02;
  interior.group.updateMatrixWorld(true);
  scene.add(interior.group);
  interiorEvening = (t) => interior.setEvening(t);
  interior.setEvening(light.t);
  progress(0.75);

  /* ------------------------------ Camera poses ------------------------------ */
  const slotOf = (id: string) => B.slots.find((s) => s.unit.id === id)!;
  const showFront = showSlot.facade.clone();
  const n = showSlot.normal;
  const regSlot = slotOf('B-3.2');
  const regEye = regSlot.facade.clone().addScaledVector(regSlot.normal, 1.0).add(v(0, 0.1, 0));
  const poses: Record<string, Pose> = {
    hero: { p: v(160, 50, 15), t: v(-70, 6, 95), off: [0, 0], offM: [0.1, 0] },
    location: { p: v(1250, 4400, 1300), t: v(1200, 0, -520), fit: 7000, off: [0.16, 0], offM: [0, -0.16] },
    homes: { p: v(-8, 42, 158), t: v(0, 12, -2), fit: 160, off: [-0.17, 0], offM: [0, -0.3] },
    inside: { p: showFront.clone().addScaledVector(n, 24).add(v(-6, 3.5, 0)), t: showFront.clone().add(v(0, -0.4, 0)), off: [0.15, 0], offM: [0, -0.2] },
    pool: { p: v(-36, 20, 60), t: v(2, 6, 17), off: [0.14, 0], offM: [0, -0.18] },
    gardens: { p: v(-30, 14, 72), t: v(-62, 3, 38), off: [-0.14, 0], offM: [0, -0.18] },
    gym: { p: v(57, 12, 49), t: v(36, 2, 36), off: [0.14, 0], offM: [0, -0.18] },
    parking: { p: v(62, 34, -104), t: v(8, 6, -48), off: [-0.14, 0], offM: [0, -0.18] },
    register: { p: regEye, t: regEye.clone().add(v(-62, -9, 100)), off: [0, 0], offM: [0, 0] },
  };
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

  /* ------------------------------ Scroll-driven camera (GSAP + ScrollTrigger) ------------------------------ */
  const proxy = { px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, ox: 0, oy: 0 };
  const poseVals = (name: string, drift = 0) => {
    const pose = poses[name];
    const f = fitted(pose, { p: new THREE.Vector3(), t: new THREE.Vector3() });
    if (drift) {
      // slow cinematic dolly + slight orbit while the visitor reads the panel
      const off = f.p.clone().sub(f.t);
      off.applyAxisAngle(v(0, 1, 0), 0.05 * drift).multiplyScalar(1 - 0.06 * drift);
      f.p.copy(f.t).add(off);
    }
    const o = (isMobile() ? pose.offM : pose.off) ?? [0, 0];
    return { px: f.p.x, py: f.p.y, pz: f.p.z, tx: f.t.x, ty: f.t.y, tz: f.t.z, ox: o[0], oy: o[1] };
  };
  interface Stop { name: string; el: HTMLElement; top: number; h: number }
  let stops: Stop[] = [];
  let tl: gsap.core.Timeline | null = null;
  let trig: ScrollTrigger | null = null;
  const absTop = (el: HTMLElement) => el.getBoundingClientRect().top + scrollY;
  const buildPath = () => {
    tl?.kill();
    trig?.kill();
    const vh = innerHeight;
    const max = Math.max(1, document.documentElement.scrollHeight - vh);
    stops = Array.from(document.querySelectorAll<HTMLElement>('[data-cam]')).map((el) => ({ name: el.dataset.cam!, el, top: absTop(el), h: el.offsetHeight }));
    Object.assign(proxy, poseVals(stops[0].name));
    tl = gsap.timeline({ paused: true });
    let prevEnd = 0;
    stops.forEach((s, i) => {
      let holdStart = 0;
      if (i > 0) {
        const start = Math.max(prevEnd, s.top - vh);
        const end = Math.max(start + 1, s.top - vh * 0.12);
        tl!.to(proxy, { ...poseVals(s.name), duration: end - start, ease: 'power2.inOut' }, start);
        holdStart = end;
      }
      const holdEnd = s.top + s.h - vh;
      if (holdEnd > holdStart + 1) tl!.to(proxy, { ...poseVals(s.name, 1), duration: holdEnd - holdStart, ease: 'none' }, holdStart);
      prevEnd = Math.max(holdEnd, holdStart);
    });
    tl.set({}, {}, max);
    trig = ScrollTrigger.create({ start: 0, end: max, scrub: 1, animation: tl });
  };

  /* ------------------------------ Overrides: unit focus & interior ------------------------------ */
  const ov = { blend: 0, p: new THREE.Vector3(), t: new THREE.Vector3() };
  let camMode: 'scroll' | 'unit' | 'interior' = 'scroll';
  let selected = -1;
  let hovered = -1;
  let filter = 'all';
  const look = { yaw: 0, pitch: 0, gy: 0, gp: 0 };
  const roomById = (id: RoomId) => interior.rooms.find((r) => r.id === id)!;
  const toWorld = (p: V3) => interior.group.localToWorld(p.clone());
  const sp = new THREE.Vector3(), st = new THREE.Vector3();

  const flyTo = (p: V3, t: V3, dur = 1.6) => {
    if (ov.blend < 0.01) {
      ov.p.copy(camera.position);
      ov.t.copy(sp).lerp(st, 1);
      ov.t.copy(st);
    }
    gsap.to(ov.p, { x: p.x, y: p.y, z: p.z, duration: dur, ease: 'power3.inOut', overwrite: true });
    gsap.to(ov.t, { x: t.x, y: t.y, z: t.z, duration: dur, ease: 'power3.inOut', overwrite: true });
    gsap.to(ov, { blend: 1, duration: dur * 0.7, ease: 'power2.inOut', overwrite: true });
  };
  const release = (dur = 1.2) => gsap.to(ov, { blend: 0, duration: dur, ease: 'power2.inOut', overwrite: true });

  const recolor = () => {
    UNITS.forEach((u, i) => {
      const match = filter === 'all' || String(u.type.beds) === filter;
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
      if (camMode === 'unit') { camMode = 'scroll'; release(); }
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

  const goRoom = (id: RoomId, dur = 1.4) => {
    const r = roomById(id);
    look.yaw = 0; look.pitch = 0; gyroBase = null;
    flyTo(toWorld(r.eye), toWorld(r.lookAt), dur);
    hotspots.forEach((h) => (h.hidden = h.dataset.room === id));
  };
  const enterInterior = () => {
    if (camMode === 'unit') { selected = -1; recolor(); hooks.onUnitPicked(null); }
    camMode = 'interior';
    enableGyro();
    hooks.onInterior(true);
    goRoom('living', 2.2);
  };
  const exitInterior = (releaseCam = true) => {
    if (camMode !== 'interior') return;
    camMode = 'scroll';
    hooks.onInterior(false);
    hotspots.forEach((h) => (h.hidden = true));
    if (releaseCam) release(1.6);
  };

  /* ------------------------------ Labels & hotspots (DOM) ------------------------------ */
  const labels = region.landmarks.map((l) => {
    const el = document.createElement('div');
    el.className = 'lbl' + (l.home ? ' home' : '');
    el.innerHTML = `<div class="lbl-card"><b>${l.title}</b><span>${l.time}</span></div>`;
    labelsEl.appendChild(el);
    return { l, el };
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

  /* ------------------------------ Picking ------------------------------ */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let active = 'hero';
  let pickable = false;
  let down: { x: number; y: number; t: number } | null = null;
  let dragging = false;
  const pickAt = (cx: number, cy: number) => {
    ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(B.overlay, false)[0];
    return hit?.instanceId ?? -1;
  };
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    dragging = camMode === 'interior';
  });
  addEventListener('pointerup', (e) => {
    if (down && camMode === 'interior') dragging = false;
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
      look.yaw += e.movementX * 0.0045 * (e.pointerType === 'touch' ? 1.4 : 1);
      if (e.pointerType !== 'touch') look.pitch = THREE.MathUtils.clamp(look.pitch + e.movementY * 0.003, -0.7, 0.7);
      return;
    }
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

  /* ------------------------------ Optional Meshy GLB replacements ------------------------------ */
  loadGlbSlots(scene, { palms: site.palmSlots }).then((changed) => {
    if (changed) renderer.shadowMap.needsUpdate = true;
  });

  /* ------------------------------ Render loop ------------------------------ */
  const clock = new THREE.Timer();
  let running = false;
  let covered = false;
  let raf = 0;
  const viewOff = { x: 0, y: 0 };
  let frameAvg = 16;
  let frames = 0;
  const lookDir = new THREE.Vector3();
  const tgt = new THREE.Vector3();
  const showOverlay = { o: 0 };

  const sectionAt = (y: number) => {
    let name = stops[0]?.name ?? 'hero';
    for (const s of stops) if (y >= s.top - innerHeight * 0.5) name = s.name;
    if (stops.length && y > stops[stops.length - 1].top + stops[stops.length - 1].h - innerHeight * 0.5) name = 'gallery';
    return name;
  };

  const onSection = (name: string, prev: string) => {
    if (prev === 'homes' && camMode === 'unit') { focusUnit(null); hooks.onUnitPicked(null); }
    if (prev === 'inside' && camMode === 'interior') exitInterior();
    if (name === 'location') gsap.fromTo(region.routeUniforms.uDraw, { value: 0 }, { value: 1, duration: 2.6, ease: 'power2.inOut', delay: 0.4 });
    if (name === 'register' && mode === 'day' && !shot) setLighting('sunset');
  };

  const tick = () => {
    raf = requestAnimationFrame(tick);
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    if (covered) return;
    const t0 = performance.now();
    waterUniforms.uTime.value += dt;
    region.routeUniforms.uTime.value += dt;

    const name = shot ? shot : sectionAt(scrollY);
    if (name !== active) { const prev = active; active = name; onSection(name, prev); }

    // scroll pose
    sp.set(proxy.px, proxy.py, proxy.pz);
    st.set(proxy.tx, proxy.ty, proxy.tz);
    camera.position.copy(sp).lerp(ov.p, ov.blend);
    tgt.copy(st).lerp(ov.t, ov.blend);
    if (camMode === 'interior' && ov.blend > 0.98) {
      lookDir.copy(ov.t).sub(ov.p).normalize();
      lookDir.applyAxisAngle(v(0, 1, 0), -(look.yaw + look.gy));
      const right = new THREE.Vector3().crossVectors(lookDir, v(0, 1, 0)).normalize();
      lookDir.applyAxisAngle(right, -(look.pitch + look.gp));
      tgt.copy(camera.position).addScaledVector(lookDir, 5);
    }
    camera.lookAt(tgt);
    const near = camera.position.y > 600 ? 8 : ov.blend > 0.5 && camMode === 'interior' ? 0.08 : 0.5;
    if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }

    // framing offset so the subject sits beside (desktop) or above (mobile) the text panel
    const inInterior = camMode === 'interior' ? 1 : 0;
    const tx = proxy.ox * (1 - ov.blend * (inInterior ? 1 : 0.4));
    const ty = proxy.oy * (1 - ov.blend * (inInterior ? 1 : 0.2));
    viewOff.x += (tx - viewOff.x) * 0.08;
    viewOff.y += (ty - viewOff.y) * 0.08;
    camera.setViewOffset(innerWidth, innerHeight, -viewOff.x * innerWidth, -viewOff.y * innerHeight, innerWidth, innerHeight);

    sky.position.copy(camera.position);
    (scene.fog as THREE.FogExp2).density = camera.position.y > 600 ? 0.00004 : 0.000105;

    // section-specific layers
    const wantOverlay = active === 'homes' ? 1 : 0;
    showOverlay.o += (wantOverlay - showOverlay.o) * 0.1;
    (B.overlay.material as THREE.MeshBasicMaterial).opacity = showOverlay.o * 0.62;
    B.overlay.visible = showOverlay.o > 0.01;
    pickable = active === 'homes' && showOverlay.o > 0.5;
    const ro = region.routeUniforms.uOpacity;
    ro.value += ((active === 'location' ? 1 : 0) - ro.value) * 0.08;
    region.routes.visible = ro.value > 0.01;
    for (const { l, el } of labels) place(el, l.pos, ro.value > 0.5);
    if (camMode === 'interior' && ov.blend > 0.9) hotspots.forEach((h) => !h.hidden && place(h, toWorld(roomById(h.dataset.room as RoomId).hotspot), true));
    else hotspots.forEach((h) => h.classList.remove('on'));
    place(tip, hovered >= 0 ? B.slots[hovered].facade.clone().add(v(0, 2.2, 0)) : camera.position, hovered >= 0 && pickable);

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
      duration: 2.4,
      ease: 'power2.inOut',
      overwrite: true,
      onUpdate: applyLight,
      onComplete: bakeEnv,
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

  const api: WorldApi = {
    focusUnit,
    setFilter: (b) => { filter = b; recolor(); },
    enterInterior,
    exitInterior: () => exitInterior(),
    goRoom: (id) => { if (camMode !== 'interior') enterInterior(); goRoom(id as RoomId); },
    setLighting,
  };

  // Debug / capture hooks used to render the gallery stills from this very scene.
  const w = window as unknown as Record<string, unknown>;
  w.__world = {
    pose(name: string) { const s = poseVals(name); s.ox = 0; s.oy = 0; camMode = 'scroll'; Object.assign(proxy, s); ov.blend = 0; },
    set(p: number[], t: number[]) { camMode = 'scroll'; Object.assign(proxy, { px: p[0], py: p[1], pz: p[2], tx: t[0], ty: t[1], tz: t[2], ox: 0, oy: 0 }); ov.blend = 0; },
    room(id: RoomId) { camMode = 'interior'; const r = roomById(id); ov.p.copy(toWorld(r.eye)); ov.t.copy(toWorld(r.lookAt)); ov.blend = 1; look.yaw = 0; look.pitch = 0; },
    light(m: 'day' | 'sunset') { mode = m; light.t = m === 'sunset' ? 1 : 0; applyLight(); bakeEnv(); },
    capture(type = 'image/webp', q = 0.82) { renderer.render(scene, camera); return canvas.toDataURL(type, q); },
    info() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, tier, dpr }; },
  };
  if (shot) w.__shotReady = true;
  return api;
}
