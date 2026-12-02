/* The live tour: the Blender world (./content) in a real-time camera driven by the page.
   Scrolling flies the camera from chapter to chapter (Lenis + GSAP ScrollTrigger); in any chapter the visitor
   can drag to look around (pinch or ctrl + wheel to come closer) and the view eases back when the next chapter
   starts. The homes chapter shows the 40 apartments as coloured volumes to hover and pick; the show apartment
   is walked into. Camera poses, units, pins and rooms come from blender/data/world.json (three.js metres). */
import * as THREE from 'three';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import type { AppHooks, WorldApi } from '../main';
import { UNITS, STATUS_LABEL, fmtPrice, FLOOR_H } from '../data/units';
import WORLD from '../../blender/data/world.json';
import STILLS from '../data/stills.json';
import RENDERS from '../data/renders.json';
import { createInteract, type Hotspot, type BuildingHit } from './interact';
import { loadWorld } from './content';
import { makePost } from './post';

gsap.registerPlugin(ScrollTrigger);

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const va = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const clamp01 = (x: number) => clamp(x, 0, 1);
/* Camera moves are interpolated in spherical coordinates around the look-at point, so the camera arcs around
   the buildings like a drone instead of travelling in straight lines through them. */
interface Sph { lr: number; th: number; ph: number }
const toSph = (p: V3, t: V3): Sph => {
  const dx = p.x - t.x, dy = p.y - t.y, dz = p.z - t.z;
  const r = Math.max(Math.hypot(dx, dy, dz), 0.01);
  return { lr: Math.log(r), th: Math.atan2(dx, dz), ph: Math.acos(clamp(dy / r, -1, 1)) };
};
const fromSph = (out: V3, t: V3, lr: number, th: number, ph: number) => {
  const r = Math.exp(lr);
  return out.set(t.x + r * Math.sin(ph) * Math.sin(th), t.y + r * Math.cos(ph), t.z + r * Math.sin(ph) * Math.cos(th));
};
const wrapTo = (a: number, ref: number) => ref + Math.atan2(Math.sin(a - ref), Math.cos(a - ref));
interface Pose { p: V3; t: V3; fit?: number; off?: [number, number]; offM?: [number, number] }
// photo mode (Cycles stills at rest): by default only for the views whose still shows the current world
// (src/data/renders.json, written by scripts/publish-renders.mjs); the rest stay live until re-rendered
const PHOTO_CURRENT = new Set((RENDERS as { current: string[] }).current);
const EASE_FLY = 'power3.inOut';
const DUR_FLY = 2.8;
const SCRUB = 2.2;
const PLATEAU = 6;
const STATUS_COLOR: Record<string, THREE.Color> = {
  available: new THREE.Color('#4f9e78'), reserved: new THREE.Color('#d4a24c'), sold: new THREE.Color('#a95a50'), muted: new THREE.Color('#d9d2c6'),
};
type Cam = { p: number[]; t: number[]; off?: number[]; offM?: number[] };
const CAMS = WORLD.cameras as unknown as Record<string, Cam>;
const WUNITS = WORLD.units as unknown as { id: string; building: string; floor: number; box: number[]; facade: number[]; normal: number[] }[];
const WBLD = WORLD.buildings as unknown as { id: string; name: string; center: number[]; size: number[]; rotY: number }[];
type Still = { p: number[]; t: number[]; fov: number; off: number[] };
const SV = (STILLS as unknown as { views: Record<string, Still> }).views;
const ROOMS = WORLD.rooms as unknown as { id: string; label: string; eye: number[]; lookAt: number[]; hotspot: number[] }[];

export async function startWorld(hooks: AppHooks): Promise<WorldApi> {
  const stage = document.getElementById('stage')!;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const small = Math.min(screen.width, screen.height) < 600;
  const tier = (nav.deviceMemory || 4) >= 8 && (nav.hardwareConcurrency || 4) >= 8 && !small ? 'high' : small ? 'low' : 'mid';
  let dpr = Math.min(devicePixelRatio || 1, tier === 'high' ? 1.6 : tier === 'mid' ? 1.4 : 1.25);

  // alpha: at rest the canvas draws only the interactive layer over the Cycles still (photo mode, below)
  const renderer = new THREE.WebGLRenderer({ antialias: tier !== 'low', powerPreference: 'high-performance', alpha: true });
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = THREE.AgXToneMapping; // as Blender's view transform
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = 'live';
  stage.prepend(canvas);
  const labelsEl = document.createElement('div');
  labelsEl.id = 'labels';
  stage.appendChild(labelsEl);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 9000);
  const world = await loadWorld(renderer, scene, tier, (p) => hooks.onProgress(0.05 + p * 0.8), ROOMS.flatMap((r) => [r.eye, r.hotspot]));
  // ambient occlusion + the renders' grade; phones skip the occlusion
  const post = makePost(renderer, scene, camera, tier !== 'low');

  /* ------------------------------------------------------------------------ camera poses -- */
  const isMobile = () => innerWidth < 761;
  const poses: Record<string, Pose> = {};
  for (const [k, c] of Object.entries(CAMS)) poses[k] = { p: va(c.p), t: va(c.t), off: (c.off ?? [0, 0]) as [number, number], offM: (c.offM ?? [0, 0]) as [number, number] };
  // viewpoints around the development (the strip in the homes chapter)
  const STATION_C = v(0, PLATEAU + 7, -8);
  const STATIONS = [{ id: 'south', th: 0.2 }, { id: 'east', th: Math.PI * 0.52 }, { id: 'north', th: Math.PI * 0.96 }, { id: 'west', th: -Math.PI * 0.5 }];
  for (const s of STATIONS) poses['st-' + s.id] = { p: fromSph(new THREE.Vector3(), STATION_C, Math.log(150), s.th, 1.08), t: STATION_C.clone(), fit: 175, off: [-0.17, 0], offM: [0, -0.3] };
  // the Cycles stills' own cameras (blender/export_cams.py): at rest the live view is exactly the still's
  for (const [k, c] of Object.entries(SV)) {
    if (k.startsWith('room-')) continue;
    poses[k] = { p: va(c.p), t: va(c.t), off: [c.off[0], c.off[1]], offM: poses[k]?.offM ?? [0, -0.3], fit: poses[k]?.fit };
  }
  if (poses['st-south']) poses.homes = { ...poses['st-south'], fit: 160 };
  else if (poses.homes) poses.homes.fit = 160;
  const fitted = (pose: Pose, out: { p: V3; t: V3 }) => {
    out.t.copy(pose.t); out.p.copy(pose.p);
    if (pose.fit && isMobile()) {
      const hHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (innerWidth / innerHeight));
      const need = pose.fit / 2 / Math.tan(hHalf);
      const dir = out.p.clone().sub(out.t); const d = dir.length();
      out.p.copy(out.t).addScaledVector(dir.normalize(), Math.max(d, Math.min(need, d * 2.4)));
    }
    return out;
  };

  /* -------------------------------------------------------- scroll-driven camera path -- */
  const lenis = new Lenis({ lerp: 0.075, wheelMultiplier: 0.8, touchMultiplier: 1.2, anchors: { duration: 2.6, offset: 0 }, prevent: (node) => !!node.closest?.('[data-lenis-prevent]') });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  document.documentElement.classList.add('lenis-on');
  const proxy = { tx: 0, ty: 0, tz: 0, lr: 0, th: 0, ph: 1, ox: 0, oy: 0 };
  const poseVals = (name: string, drift = 0) => {
    const pose = poses[name] ?? poses.hero;
    const f = fitted(pose, { p: new THREE.Vector3(), t: new THREE.Vector3() });
    if (drift) { // a slow dolly + orbit while the visitor reads
      const off = f.p.clone().sub(f.t);
      off.applyAxisAngle(v(0, 1, 0), 0.07 * drift).multiplyScalar(1 - 0.08 * drift);
      f.p.copy(f.t).add(off);
    }
    const o = (isMobile() ? pose.offM : pose.off) ?? [0, 0];
    const s = toSph(f.p, f.t);
    return { tx: f.t.x, ty: f.t.y, tz: f.t.z, lr: s.lr, th: s.th, ph: s.ph, ox: o[0], oy: o[1] };
  };
  interface Stop { name: string; el: HTMLElement; top: number; h: number }
  let stops: Stop[] = [];
  let tl: gsap.core.Timeline | null = null, trig: ScrollTrigger | null = null, maxScroll = 1;
  const absTop = (el: HTMLElement) => el.getBoundingClientRect().top + scrollY;
  const secTop = (id: string) => stops.find((s) => s.el.id === id || s.name === id);
  const buildPath = () => {
    tl?.kill(); trig?.kill();
    const vh = innerHeight;
    maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    stops = Array.from(document.querySelectorAll<HTMLElement>('[data-cam]')).map((el) => ({ name: el.dataset.cam!, el, top: absTop(el), h: el.offsetHeight }));
    Object.assign(proxy, poseVals(stops[0]?.name ?? 'hero'));
    tl = gsap.timeline({ paused: true });
    let prevEnd = 0, lastTh = proxy.th;
    stops.forEach((s, i) => {
      let holdStart = 0;
      if (i > 0) {
        const start = Math.max(prevEnd, s.top - vh * 1.1), end = Math.max(start + 1, s.top + vh * 0.05);
        const pv = poseVals(s.name); pv.th = lastTh = wrapTo(pv.th, lastTh);
        tl!.to(proxy, { ...pv, duration: end - start, ease: 'sine.inOut' }, start);
        holdStart = end;
      }
      const holdEnd = s.top + s.h - vh;
      if (holdEnd > holdStart + 1) {
        const dv = poseVals(s.name); dv.th = lastTh = wrapTo(dv.th, lastTh); // held still: the camera rests on the Cycles still
        tl!.to(proxy, { ...dv, duration: holdEnd - holdStart, ease: 'none' }, holdStart);
      }
      prevEnd = Math.max(holdEnd, holdStart);
    });
    tl.set({}, {}, maxScroll);
    trig = ScrollTrigger.create({ start: 0, end: maxScroll, scrub: SCRUB, animation: tl });
  };

  /* ------------------------------------------------------- overrides: units, rooms, pois -- */
  const ov = { blend: 0, p: new THREE.Vector3(), t: new THREE.Vector3() };
  let camMode: 'scroll' | 'unit' | 'interior' = 'scroll';
  let selected = -1, hovered = -1, filter = 'all', bfilter = 'all', station = -1;
  const look = { yaw: 0, pitch: 0, gy: 0, gp: 0, sy: 0, sp: 0 };
  const sp = new THREE.Vector3(), st = new THREE.Vector3();
  let flyTween: gsap.core.Tween | null = null;
  let ovOff: [number, number] | null = null; // the framing offset of the still a fly lands on
  const flyTo = (p: V3, t: V3, dur = DUR_FLY, arc = true, off: [number, number] | null = null) => {
    ovOff = off;
    if (ov.blend < 0.01) { ov.p.copy(camera.position); ov.t.copy(st); }
    const p0 = ov.p.clone(), t0 = ov.t.clone();
    const a = toSph(p0, t0), b = toSph(p, t);
    b.th = wrapTo(b.th, a.th);
    const travel = t0.distanceTo(t) + Math.abs(Math.exp(a.lr) - Math.exp(b.lr)) + Math.abs(b.th - a.th) * Math.exp(a.lr);
    const lift = Math.min(0.28, travel / 600);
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

  // the apartments: coloured volumes (status), hovered and picked in the homes chapter
  const unitIndex = new Map(UNITS.map((u, i) => [u.id, i]));
  const slots = UNITS.map((u) => {
    const w = WUNITS.find((x) => x.id === u.id)!;
    return { unit: u, box: new THREE.Matrix4().fromArray(w.box), facade: va(w.facade), normal: va(w.normal) };
  });
  const overlayMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false, fog: false });
  const overlay = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), overlayMat, slots.length);
  overlay.renderOrder = 10; overlay.frustumCulled = false; overlay.visible = false;
  overlay.layers.enable(1); // layer 1: drawn over the Cycles still in photo mode
  scene.add(overlay);
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  let revealed = -1;
  const reveal = (y: number) => {
    const k = Math.round(y * 4) / 4;
    if (k === revealed) return;
    revealed = k;
    slots.forEach((s, i) => overlay.setMatrixAt(i, s.facade.y - FLOOR_H / 2 <= y ? s.box : hidden));
    overlay.instanceMatrix.needsUpdate = true;
  };
  const recolor = () => {
    UNITS.forEach((u, i) => {
      const match = (filter === 'all' || String(u.type.beds) === filter) && (bfilter === 'all' || u.building === bfilter);
      const c = (match ? STATUS_COLOR[u.status] : STATUS_COLOR.muted).clone();
      if (i === hovered && match) c.lerp(new THREE.Color('#ffffff'), 0.35);
      if (i === selected) c.lerp(new THREE.Color('#ffffff'), 0.5);
      overlay.setColorAt(i, c);
    });
    overlay.instanceColor!.needsUpdate = true;
  };
  recolor();

  const focusUnit = (id: string | null) => {
    if (!id) {
      selected = -1; recolor();
      if (camMode === 'unit') { if (station >= 0) goStation(station); else { camMode = 'scroll'; release(); } }
      return;
    }
    const i = unitIndex.get(id); if (i == null) return;
    const s = slots[i];
    selected = i; recolor();
    if (camMode === 'interior') exitInterior(false);
    camMode = 'unit';
    const dist = isMobile() ? 52 : 42;
    const side = new THREE.Vector3(-s.normal.z, 0, s.normal.x);
    flyTo(s.facade.clone().addScaledVector(s.normal, dist).addScaledVector(side, isMobile() ? 0 : -9).add(v(0, 5, 0)),
      s.facade.clone().addScaledVector(side, isMobile() ? 0 : -6).add(v(0, isMobile() ? -5 : 0, 0)));
  };
  const goStation = (i: number) => {
    if (camMode === 'interior') exitInterior(false);
    station = (i + STATIONS.length) % STATIONS.length;
    camMode = 'unit';
    const f = fitted(poses['st-' + STATIONS[station].id], { p: new THREE.Vector3(), t: new THREE.Vector3() });
    flyTo(f.p, f.t, DUR_FLY + 0.4, true, isMobile() ? null : (poses['st-' + STATIONS[station].id].off ?? null));
    hooks.onStation?.(station);
  };

  /* the show apartment: walk in, look around, step between rooms */
  let gyroBase: { a: number; b: number } | null = null, orientationOn = false;
  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null) return;
    if (!gyroBase) gyroBase = { a: e.alpha, b: e.beta };
    let da = e.alpha - gyroBase.a; if (da > 180) da -= 360; if (da < -180) da += 360;
    look.gy = THREE.MathUtils.degToRad(da) * 0.9;
    look.gp = clamp(THREE.MathUtils.degToRad(e.beta - gyroBase.b) * 0.6, -0.6, 0.6);
  };
  const enableGyro = async () => {
    if (orientationOn || !('DeviceOrientationEvent' in window) || !matchMedia('(pointer: coarse)').matches) return;
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    try { if (DOE.requestPermission && (await DOE.requestPermission()) !== 'granted') return; addEventListener('deviceorientation', onOrient); orientationOn = true; } catch { /* drag still works */ }
  };
  const hotspots = ROOMS.map((r) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'hotspot'; b.dataset.room = r.id; b.textContent = r.label; b.hidden = true; b.tabIndex = -1;
    b.addEventListener('click', () => goRoom(r.id));
    labelsEl.appendChild(b);
    return b;
  });
  const roomById = (id: string) => ROOMS.find((r) => r.id === id) ?? ROOMS[0];
  const goRoom = (id: string, dur = 2.6) => {
    const r = roomById(id);
    gsap.to(look, { yaw: 0, pitch: 0, duration: dur * 0.6, ease: 'sine.inOut', overwrite: true });
    gyroBase = null;
    const rs = SV['room-' + id];
    flyTo(va(rs ? rs.p : r.eye), va(rs ? rs.t : r.lookAt), dur, false);
    hotspots.forEach((h) => (h.hidden = h.dataset.room === id));
  };
  const enterInterior = () => {
    world.loadInterior();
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

  /* labels (the setting) and pins (amenities, buildings) */
  const labels = (WORLD.landmarks as { id: string; title: string; time: string; pos: number[]; home?: boolean }[]).map((l, i) => {
    const el = document.createElement('div');
    el.className = 'lbl' + (l.home ? ' home' : '');
    el.innerHTML = '<div class="lbl-card"><b></b><span></span></div>';
    el.querySelector('b')!.textContent = l.title; el.querySelector('span')!.textContent = l.time;
    labelsEl.appendChild(el);
    return { pos: va(l.pos), el, i, home: !!l.home };
  });
  const tip = document.createElement('div');
  tip.className = 'lbl';
  labelsEl.appendChild(tip);
  const _proj = new THREE.Vector3();
  const blockers = () => {
    const out: DOMRect[] = [];
    const panel = document.querySelector(`[data-cam="${active}"] .panel`);
    for (const e of [panel, document.querySelector('.rail')]) { const r = e?.getBoundingClientRect(); if (r && r.width && r.height && r.right > 0 && r.left < innerWidth) out.push(r); }
    return out;
  };
  let block: DOMRect[] = [];
  const place = (el: HTMLElement, pos: V3, on: boolean) => {
    _proj.copy(pos).project(camera);
    const x = ((_proj.x + 1) / 2) * innerWidth, y = ((1 - _proj.y) / 2) * innerHeight;
    const vis = on && _proj.z < 1 && Math.abs(_proj.x) < 1.05 && Math.abs(_proj.y) < 1.05 && !block.some((b) => x > b.left - 12 && x < b.right + 12 && y > b.top - 12 && y < b.bottom + 40);
    el.classList.toggle('on', vis);
    if (vis) el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  };
  const hotspotsData: Hotspot[] = (WORLD.hotspots as { id: string; title: string; subtitle: string; kind: Hotspot['kind']; pos: number[] }[]).map((h) => {
    let subtitle = h.subtitle;
    if (h.id.startsWith('bld-')) { const homes = UNITS.filter((u) => u.building === h.id.slice(4)); subtitle = `${homes.filter((u) => u.status === 'available').length} of ${homes.length} homes available`; }
    return { id: h.id, title: h.title, subtitle, position: va(h.pos), kind: h.kind };
  });
  const buildingHits: BuildingHit[] = WBLD.map((b) => {
    const homes = UNITS.filter((u) => u.building === b.id);
    const box = new THREE.Box3().setFromCenterAndSize(va(b.center), va(b.size).add(v(1.6, 0, 1.6)));
    return { id: 'bld-' + b.id, name: b.name, meta: `${homes.length} homes · ${homes.filter((u) => u.status === 'available').length} available`, box };
  });
  const buildingPose = (id: string) => {
    const b = WBLD.find((x) => 'bld-' + x.id === id)!;
    const n = v(Math.sin(b.rotY), 0, Math.cos(b.rotY));
    const c = v(b.center[0], PLATEAU + 9, b.center[2]);
    return { p: c.clone().addScaledVector(n, isMobile() ? 92 : 70).add(v(isMobile() ? 0 : 14, 14, 0)), t: c.clone().add(v(0, 2, 0)) };
  };
  let poi: string | null = null;
  let active = 'hero';
  const openPoi = (id: string) => {
    if (active === 'homes' && id.startsWith('bld-')) {
      bfilter = id.slice(4); recolor(); hooks.onBuildingFilter?.(bfilter);
      camMode = 'unit'; const bp = buildingPose(id); flyTo(bp.p, bp.t);
      return;
    }
    if (camMode === 'interior') exitInterior(false);
    poi = id; camMode = 'unit';
    interact.setActive(id);
    if (id.startsWith('bld-')) { const bp = buildingPose(id); flyTo(bp.p, bp.t); }
    else { const f = fitted(poses[id] ?? poses.pool, { p: new THREE.Vector3(), t: new THREE.Vector3() }); flyTo(f.p, f.t); }
    hooks.onInfo?.(id);
  };
  const closePoi = (releaseCam = true) => {
    if (!poi) return;
    poi = null; interact.setActive(null); hooks.onInfo?.(null);
    if (releaseCam && camMode === 'unit') { camMode = 'scroll'; release(); }
  };
  const interact = createInteract({
    camera, dom: canvas, layer: labelsEl, hotspots: hotspotsData, buildings: buildingHits,
    onHotspot: (id) => openPoi(id), onBuilding: (id) => openPoi(id), onBuildingHover: () => {}, onExploreChange: () => {},
    // a pin never shows through the chapter's text or the rail (its card runs ~220 px right of the dot)
    covered: (x, y) => block.some((b) => x > b.left - 230 && x < b.right + 14 && y > b.top - 24 && y < b.bottom + 24),
  });

  /* ------------------------------------------- pointer: free look, picking, parallax -- */
  // free look: drag turns the view around what it looks at, pinch / ctrl+wheel comes closer
  const free = { th: 0, ph: 0, lr: 0, tth: 0, tph: 0, tlr: 0 };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  let pickable = false;
  let down: { x: number; y: number; t: number; moved: boolean } | null = null;
  const touches = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const pickAt = (cx: number, cy: number) => {
    ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    for (const hit of ray.intersectObject(overlay, false)) {
      const i = hit.instanceId ?? -1; if (i < 0) continue;
      const u = UNITS[i];
      if (filter !== 'all' && String(u.type.beds) !== filter) continue;
      if (bfilter !== 'all' && u.building !== bfilter) continue;
      if (slots[i].facade.y - FLOOR_H / 2 > revealed) continue;
      return i;
    }
    return -1;
  };
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mouse.x = (e.clientX / innerWidth) * 2 - 1; mouse.y = (e.clientY / innerHeight) * 2 - 1; } }, { passive: true });
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('is-drag');
  });
  canvas.addEventListener('pointermove', (e) => {
    const tp = touches.get(e.pointerId);
    if (tp && down) {
      const dx = e.clientX - tp.x, dy = e.clientY - tp.y;
      tp.x = e.clientX; tp.y = e.clientY;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) down.moved = true;
      if (touches.size === 2) {
        const [a, b] = [...touches.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) free.tlr = clamp(free.tlr - Math.log(d / pinch), -1.2, 0.6);
        pinch = d; return;
      }
      if (camMode === 'interior') {
        look.yaw += dx * 0.0042 * (e.pointerType === 'touch' ? 1.4 : 1);
        look.pitch = clamp(look.pitch + dy * 0.0028, -0.7, 0.7);
      } else if (down.moved) {
        free.tth -= dx * 0.0042; free.tph = clamp(free.tph - dy * 0.003, -0.9, 0.9);
      }
      return;
    }
    if (!pickable || e.pointerType === 'touch') return;
    const i = pickAt(e.clientX, e.clientY);
    if (i !== hovered) {
      hovered = i; canvas.style.cursor = i >= 0 ? 'pointer' : ''; recolor();
      if (i >= 0) { const u = UNITS[i]; tip.innerHTML = `<div class="lbl-card"><b>${u.id}</b><span>${STATUS_LABEL[u.status]}${u.status === 'sold' ? '' : ' · ' + fmtPrice(u.price)}</span></div>`; }
    }
  });
  const up = (e: PointerEvent) => {
    touches.delete(e.pointerId); pinch = 0;
    if (!touches.size) canvas.classList.remove('is-drag');
    if (down && !down.moved && pickable && performance.now() - down.t < 600) {
      const i = pickAt(e.clientX, e.clientY);
      if (i >= 0) { const id = UNITS[i].id; focusUnit(id); hooks.onUnitPicked(id); }
    }
    if (!touches.size) down = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { if (hovered >= 0) { hovered = -1; recolor(); canvas.style.cursor = ''; } });
  // ctrl + wheel (and trackpad pinch) comes closer; a plain wheel keeps scrolling the page
  canvas.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); free.tlr = clamp(free.tlr + e.deltaY * 0.004, -1.2, 0.6); }, { passive: false });
  addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).closest?.('input, select, textarea')) return;
    const k: Record<string, () => void> = { ArrowLeft: () => (free.tth += 0.12), ArrowRight: () => (free.tth -= 0.12), '+': () => (free.tlr = clamp(free.tlr - 0.15, -1.2, 0.6)), '-': () => (free.tlr = clamp(free.tlr + 0.15, -1.2, 0.6)) };
    if (k[e.key] && camMode !== 'interior') k[e.key]();
  });
  const settle = () => gsap.to(free, { tth: 0, tph: 0, tlr: 0, duration: 1.6, ease: 'sine.inOut', overwrite: true });

  /* ----------------------------------------------------------------------- render loop -- */
  const clock = new THREE.Timer();
  let running = false, covered = false, raf = 0, frameAvg = 16, frames = 0, lastYaw = 99, fov = 40, labelsOn = 0, overlayO = 0;
  const viewOff = { x: 0, y: 0 };
  const lookDir = new THREE.Vector3(), tgt = new THREE.Vector3(), right = new THREE.Vector3();
  const sectionAt = (y: number) => {
    let name = stops[0]?.name ?? 'hero';
    for (const s of stops) if (y >= s.top - innerHeight * 0.5) name = s.name;
    const last = stops[stops.length - 1];
    if (last && y > last.top + last.h - innerHeight * 0.5) name = 'gallery';
    return name;
  };
  const onSection = (name: string, prev: string) => {
    if (poi) closePoi();
    // nothing lingers from the previous chapter: hover tooltip, picked home, viewpoint, free look
    if (hovered >= 0) { hovered = -1; recolor(); canvas.style.cursor = ''; }
    if (prev === 'homes') { station = -1; hooks.onStation?.(-1); if (camMode === 'unit') { focusUnit(null); hooks.onUnitPicked(null); } }
    if (prev === 'inside' && camMode === 'interior') exitInterior();
    settle();
    hooks.onChapter?.(name);
  };
  /* photo mode: the Cycles stills (public/renders/<view>.webp, rendered from the cameras in src/data/stills.json) */
  const STILL_LIST = Object.entries(SV).map(([name, s]) => ({ name, p: va(s.p), dir: va(s.t).sub(va(s.p)).normalize(), fov: s.fov, off: s.off }));
  const dirV = new THREE.Vector3();
  const still = document.createElement('img');
  still.className = 'still'; still.alt = ''; still.draggable = false;
  stage.insertBefore(still, canvas); // under the canvas: the live picture fades out over it
  const stillCache = new Map<string, HTMLImageElement>();
  const big = () => Math.max(innerWidth, (innerHeight * 16) / 9) * (devicePixelRatio || 1) > 1480;
  const loadStill = (n: string) => {
    let im = stillCache.get(n);
    if (!im) { im = new Image(); im.decoding = 'async'; im.src = `${import.meta.env.BASE_URL}renders/${n}${big() ? '' : '-1280'}.webp`; stillCache.set(n, im); }
    return im;
  };
  const sizeStill = () => { // the 16:9 still, cover-fitted and centred, as the live lens
    const iw = Math.max(innerWidth, (innerHeight * 16) / 9);
    still.style.width = `${iw}px`; still.style.height = `${iw * (9 / 16)}px`;
  };
  // landscape windows only: the stills are framed for the desktop panels (phones keep the live scene)
  // ?photo=0: always live, ?photo=1: every still, even one older than the world; default: the current stills only
  const photoParam = new URLSearchParams(location.search).get('photo');
  let photoOn = photoParam !== '0';
  const stillOK = (n: string) => photoParam === '1' || PHOTO_CURRENT.has(n);
  const photoOK = () => photoOn && !isMobile() && innerWidth / innerHeight > 1.15;
  let photo: 'live' | 'in' | 'on' | 'out' = 'live', photoName = '', restName = '', restN = 0, photoT = 0;
  // after looking around, the view glides back to the chapter's still once the visitor lets it be
  let lastInput = performance.now();
  for (const ev of ['pointerdown', 'wheel', 'keydown']) addEventListener(ev, () => (lastInput = performance.now()), { passive: true });

  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (Math.abs(free.tth) + Math.abs(free.tph) + Math.abs(free.tlr) > 1e-4 && !down && performance.now() - lastInput > 6000) settle();
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    if (covered) return;
    const t0 = performance.now();
    const y = scrollY, vh = innerHeight;
    const name = sectionAt(y);
    if (name !== active) { const prev = active; active = name; onSection(name, prev); }

    st.set(proxy.tx, proxy.ty, proxy.tz);
    fromSph(sp, st, proxy.lr, proxy.th, proxy.ph);
    camera.position.copy(sp).lerp(ov.p, ov.blend);
    tgt.copy(st).lerp(ov.t, ov.blend);
    if (camMode === 'interior' && ov.blend > 0.98) {
      look.sy += (look.yaw + look.gy - look.sy) * 0.08;
      look.sp += (look.pitch + look.gp - look.sp) * 0.08;
      lookDir.copy(ov.t).sub(ov.p).normalize().applyAxisAngle(v(0, 1, 0), -look.sy);
      right.crossVectors(lookDir, v(0, 1, 0)).normalize();
      lookDir.applyAxisAngle(right, -look.sp);
      tgt.copy(camera.position).addScaledVector(lookDir, 5);
    } else {
      // free look around the target, eased
      free.th += (free.tth - free.th) * 0.1; free.ph += (free.tph - free.ph) * 0.1; free.lr += (free.tlr - free.lr) * 0.1;
      if (Math.abs(free.th) + Math.abs(free.ph) + Math.abs(free.lr) > 1e-4) {
        const s = toSph(camera.position, tgt);
        fromSph(camera.position, tgt, s.lr + free.lr, s.th + free.th, clamp(s.ph + free.ph, 0.12, 1.5));
        const g = world.groundAt(camera.position.x, camera.position.z) + 2.5;
        if (camera.position.y < g) camera.position.y = g;
      }
      // (no parallax: at rest the camera must sit exactly on the still)
    }
    camera.lookAt(tgt);
    const yaw = Math.atan2(tgt.x - camera.position.x, -(tgt.z - camera.position.z));
    if (Math.abs(yaw - lastYaw) > 0.003) { lastYaw = yaw; hooks.onHeading?.(yaw); }
    const baseFov = camMode === 'interior' ? 40 + 16 * ov.blend : 40;
    fov += (baseFov - fov) * 0.06;
    if (Math.abs(baseFov - fov) < 0.002) fov = baseFov;
    // the stills are 16:9, cover-fitted to the window: the live lens does the same (a wider window sees less height),
    // and the framing offset is a fraction of that 16:9 picture, as Blender's lens shift
    const W = innerWidth, H = innerHeight, A = W / H, wide = A >= 16 / 9;
    const iw = wide ? W : H * (16 / 9), ih = iw * (9 / 16);
    const lens = wide ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * (16 / 9) / A)) : fov;
    const near = camMode === 'interior' && ov.blend > 0.5 ? 0.08 : 0.5;
    if (camera.near !== near || Math.abs(camera.fov - lens) > 1e-4) { camera.near = near; camera.fov = lens; camera.updateProjectionMatrix(); }
    // framing: the subject beside (desktop) or above (phones) the chapter's text
    const inside = camMode === 'interior' ? 1 : 0;
    const wantX = ovOff ? proxy.ox + (ovOff[0] - proxy.ox) * ov.blend : proxy.ox * (1 - ov.blend * (inside ? 1 : 0.4));
    const wantY = ovOff ? proxy.oy + (ovOff[1] - proxy.oy) * ov.blend : proxy.oy * (1 - ov.blend * (inside ? 1 : 0.2));
    viewOff.x += (wantX - viewOff.x) * 0.05; viewOff.y += (wantY - viewOff.y) * 0.05;
    if (Math.abs(wantX - viewOff.x) < 2e-4) viewOff.x = wantX;
    if (Math.abs(wantY - viewOff.y) < 2e-4) viewOff.y = wantY;
    camera.setViewOffset(W, H, -viewOff.x * iw, -viewOff.y * ih, W, H);

    // homes: the apartments rise floor by floor with the scroll
    const homes = secTop('homes');
    const r = homes ? clamp01((y - homes.top + vh * 0.75) / (vh * 1.1)) : 0;
    overlayO += ((active === 'homes' ? 1 : 0) - overlayO) * 0.08;
    reveal(PLATEAU + r * (0.6 + 4 * FLOOR_H + 1.5) - 0.2);
    overlayMat.opacity = overlayO * 0.55;
    overlay.visible = overlayO > 0.01;
    pickable = active === 'homes' && overlayO > 0.5;
    block = blockers();
    // the setting: landmark callouts, one by one
    const loc = secTop('location');
    const lp = loc ? clamp01((y - loc.top + vh * 0.6) / vh) : 0;
    labelsOn += ((active === 'location' ? 1 : 0) - labelsOn) * 0.06;
    for (const l of labels) place(l.el, l.pos, labelsOn > 0.5 && (l.home || lp > 0.12 + l.i * 0.14));
    if (camMode === 'interior' && ov.blend > 0.9) hotspots.forEach((h) => !h.hidden && place(h, va(roomById(h.dataset.room!).hotspot), true));
    else hotspots.forEach((h) => h.classList.remove('on'));
    place(tip, hovered >= 0 ? slots[hovered].facade.clone().add(v(0, 2.2, 0)) : camera.position, hovered >= 0 && pickable);
    // pins: amenities in their chapters, buildings in the homes chapter; the hero stays clean
    const pinSections = ['pool', 'gardens', 'gym', 'parking', 'garage', 'beach', 'homes'];
    interact.update(dt, {
      showPins: pinSections.includes(active) && camMode !== 'interior' && !(active === 'homes' && selected >= 0),
      pickBuildings: false,
      kinds: active === 'homes' ? ['building'] : ['amenity', 'parking'],
    });

    // photoreal at rest: when the camera sits on one of the Cycles stills' cameras, that render cross-fades in
    // (the live picture fades out over it); the canvas then draws only the interactive layer (the apartments) on a
    // transparent background. Any movement brings the live scene back.
    let match = '';
    if (photoOK() && !down) {
      dirV.copy(tgt).sub(camera.position).normalize();
      for (const s of STILL_LIST) {
        if (!stillOK(s.name)) continue;
        if (camera.position.distanceToSquared(s.p) < 0.0025 && dirV.dot(s.dir) > 0.99997 && Math.abs(fov - s.fov) < 0.02
          && Math.abs(viewOff.x - s.off[0]) < 0.001 && Math.abs(viewOff.y - s.off[1]) < 0.001) { match = s.name; break; }
      }
    }
    if (match && match === restName) restN++; else { restName = match; restN = 0; }
    const now = performance.now();
    if (photo === 'live' && match && restN > 6) {
      const im = loadStill(match);
      if (im.complete && im.naturalWidth) {
        photoName = match; still.src = im.src; sizeStill(); still.style.opacity = '1';
        canvas.style.transition = 'opacity 0.6s ease'; canvas.style.opacity = '0'; photo = 'in'; photoT = now;
      }
    } else if ((photo === 'in' || photo === 'on') && match !== photoName) {
      photo = 'out'; canvas.style.transition = 'none'; canvas.style.opacity = '0'; void canvas.offsetWidth;
      canvas.style.transition = 'opacity 0.35s ease'; canvas.style.opacity = '1'; photoT = now;
    }
    if (photo === 'in' && now - photoT > 640) { photo = 'on'; canvas.style.transition = 'none'; canvas.style.opacity = '1'; }
    if (photo === 'out' && now - photoT > 400) { photo = 'live'; still.style.opacity = '0'; }
    if (restName && !photoName) loadStill(restName);

    if (photo === 'on') {
      // only layer 1 (the apartments), on transparent: the still shows through
      const bg = scene.background; scene.background = null;
      renderer.setRenderTarget(null); renderer.setClearColor(0x000000, 0);
      camera.layers.set(1); renderer.render(scene, camera); camera.layers.set(0);
      scene.background = bg;
    } else {
      world.update(camera, dt, tgt);
      post.render();
    }
    if (photo === 'live' || photo === 'out') photoName = '';
    frameAvg = frameAvg * 0.95 + (performance.now() - t0 + dt * 1000) * 0.5 * 0.05;
    // slow frames: give up the ambient occlusion first, then resolution
    if (++frames % 90 === 0 && frameAvg > 30) {
      if (post.ao) post.dropAO();
      else if (dpr > 1) { dpr = Math.max(1, dpr - 0.2); renderer.setPixelRatio(dpr); post.setSize(innerWidth, innerHeight, dpr); }
    }
  };
  const start = () => { if (running) return; running = true; clock.update(); raf = requestAnimationFrame(tick); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  // the gallery and the footer are opaque: no rendering behind them
  const gallery = document.getElementById('gallery');
  if (gallery) new IntersectionObserver(([e]) => { covered = e.boundingClientRect.top <= 0; }, { threshold: [0, 0.01, 0.99, 1], rootMargin: '0px 0px -99% 0px' }).observe(gallery);
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); post.setSize(innerWidth, innerHeight, dpr); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  let lastSig = '';
  ScrollTrigger.addEventListener('refresh', () => {
    const sig = document.documentElement.scrollHeight + 'x' + innerHeight + 'x' + innerWidth;
    if (sig !== lastSig) { lastSig = sig; buildPath(); }
  });

  /* ------------------------------------------------------------------------- go -- */
  buildPath();
  lastSig = document.documentElement.scrollHeight + 'x' + innerHeight + 'x' + innerWidth;
  hooks.onProgress(0.9);
  await renderer.compileAsync(scene, camera);
  // the post-processing (occlusion, tone mapping, grade) compiles on the first frames: run them behind the intro and
  // reveal the scene only once it has drawn (it showed black for seconds otherwise). They are normal frames: a
  // frame rendered before the sun's shadow map exists broke every shadow-receiving draw (no ground, no plants)
  hooks.onProgress(1);
  start();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
  stage.classList.add('is-live');
  world.loadDetails();
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => world.loadInterior(), { timeout: 10000 });
  else setTimeout(() => world.loadInterior(), 3000);

  const api: WorldApi = {
    focusUnit,
    setFilter: (b, bld) => { filter = b; bfilter = bld; recolor(); },
    station: (i) => goStation(i),
    enterInterior,
    exitInterior: () => exitInterior(),
    goRoom: (id) => { if (camMode !== 'interior') enterInterior(); goRoom(id); },
    setLighting: () => { /* one light: the evening */ },
    openPoi: (id) => openPoi(id),
    closePoi: () => closePoi(),
  };
  (window as unknown as Record<string, unknown>).__world = {
    photo: (on: boolean) => { photoOn = on; },
    photoState: () => {
      const d = tgt.clone().sub(camera.position).normalize();
      const best = STILL_LIST.map((x) => ({ n: x.name, dist: +camera.position.distanceTo(x.p).toFixed(3), ang: +(Math.acos(Math.min(1, d.dot(x.dir))) * 57.3).toFixed(3), fov: +(fov - x.fov).toFixed(3), ox: +(viewOff.x - x.off[0]).toFixed(4), oy: +(viewOff.y - x.off[1]).toFixed(4) })).sort((p, q) => p.dist - q.dist)[0];
      return { photo, photoName, restName, restN, active, camMode, best, y: Math.round(scrollY), stops: stops.map((x) => x.name + '@' + Math.round(x.top) + '+' + Math.round(x.h)).join(' '), proxy: [proxy.tx, proxy.ty, proxy.tz, proxy.ox].map((x) => +x.toFixed(2)), free: [free.th, free.ph, free.lr].map((x) => +x.toFixed(4)) };
    },
    info: () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, dpr, ...world.stats() }),
    pose: (name: string) => { Object.assign(proxy, { ...poseVals(name), ox: 0, oy: 0 }); camMode = 'scroll'; ov.blend = 0; },
    // debug: look from the residences towards a direction (e.g. the sun)
    look: (d: number[]) => { const t = v(0, 20, 0); const p = t.clone().addScaledVector(va(d).normalize(), -60); ov.p.copy(p); ov.t.copy(t.clone().addScaledVector(va(d).normalize(), 60)); ov.blend = 1; camMode = 'unit'; proxy.ox = proxy.oy = 0; },
    sun: () => world.sunDir.toArray(),
  };
  return api;
}
