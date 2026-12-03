/* The tour as Cycles renders: every view the visitor sees is a still rendered offline from the Blender master scene
   (public/renders/<view>.webp, cameras in src/data/stills.json). Nothing is rendered in the browser and no WebGL
   context is created. Chapters cross-fade as the page scrolls, with a slow scroll-linked drift while the visitor
   reads; the viewpoint strip, the show apartment's rooms and the amenity pins switch to their own stills. Pins,
   landmark labels, room hotspots and the 40 apartments are projected onto each still with its Blender camera, so they
   sit exactly on the render. This is the interim player of docs/rendering-overhaul.md: the rendered camera moves
   (image sequences) replace the cross-fades when they exist; ?live=1 still loads the old real-time scene. */
import type { AppHooks, WorldApi } from '../main';
import { UNITS, STATUS_LABEL, fmtPrice } from '../data/units';
import WORLD from '../../blender/data/world.json';
import STILLS from '../data/stills.json';

type V = number[];
type Still = { p: V; t: V; fov: number; off: V };
const SV = (STILLS as unknown as { views: Record<string, Still> }).views;
const WUNITS = WORLD.units as unknown as { id: string; building: string; box: number[]; facade: V; normal: V }[];
const WBLD = WORLD.buildings as unknown as { id: string; name: string; center: V; size: V; rotY: number }[];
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

/** A still's camera as Blender rendered it: (u, v) are fractions of the 16:9 picture (v down), z the depth. */
const projector = (s: Still) => {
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

export async function startWorld(hooks: AppHooks): Promise<WorldApi> {
  const stage = document.getElementById('stage')!;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = () => innerWidth < 761;
  const big = () => Math.max(innerWidth, (innerHeight * 16) / 9) * (devicePixelRatio || 1) > 1480;
  const url = (n: string) => `${import.meta.env.BASE_URL}renders/${n}${big() ? '' : '-1280'}.webp`;

  const frame = document.createElement('div'); frame.className = 'frame';
  const ov = document.createElement('div'); ov.id = 'labels'; ov.className = 'ov';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'units');
  ov.appendChild(svg); frame.appendChild(ov); stage.prepend(frame);

  /* ------------------------------------------------------------- stills: load, show -- */
  const imgs = new Map<string, HTMLImageElement>();
  const ready = new Map<string, Promise<void>>();
  const load = (n: string) => {
    if (!ready.has(n)) {
      const im = new Image(); im.alt = ''; im.decoding = 'async'; im.draggable = false; im.src = url(n);
      imgs.set(n, im); frame.insertBefore(im, ov);
      ready.set(n, im.decode().catch(() => undefined));
    }
    return ready.get(n)!;
  };
  let shown = '', want = '', z = 1;
  const show = async (n: string) => {
    if (!SV[n]) n = 'hero';
    want = n;
    if (n === shown) return;
    await load(n);
    if (want !== n) return; // the visitor moved on while it decoded
    const im = imgs.get(n)!;
    im.style.zIndex = String(++z); im.classList.add('is-on');
    ov.style.zIndex = String(z + 1); // pins and outlines stay above every picture
    const prev = shown; shown = n;
    overlays();
    // the one underneath goes once the new picture covers it, so nothing dark shows between two stills
    setTimeout(() => { if (prev && prev !== shown) imgs.get(prev)?.classList.remove('is-on'); }, reduce ? 300 : 950);
    const s = SV[n];
    hooks.onHeading?.(Math.atan2(s.t[0] - s.p[0], -(s.t[2] - s.p[2])));
  };

  /* --------------------------------------------------------- chapters from the scroll -- */
  interface Stop { name: string; el: HTMLElement; top: number; h: number }
  let stops: Stop[] = [];
  const measure = () => {
    stops = Array.from(document.querySelectorAll<HTMLElement>('[data-cam]')).map((el) => ({ name: el.dataset.cam!, el, top: el.getBoundingClientRect().top + scrollY, h: el.offsetHeight }));
  };
  const sectionAt = (y: number) => {
    let name = stops[0]?.name ?? 'hero';
    for (const s of stops) if (y >= s.top - innerHeight * 0.5) name = s.name;
    const last = stops[stops.length - 1];
    if (last && y > last.top + last.h - innerHeight * 0.5) name = 'gallery';
    return name;
  };
  const chapterStill = (name: string) => (name === 'homes' ? 'st-south' : name === 'gallery' ? 'register' : name);

  /* ------------------------------------------------------ modes: stations, rooms, pois -- */
  let mode: 'scroll' | 'station' | 'interior' | 'poi' = 'scroll';
  let active = '', station = -1, room = 'living', poi: string | null = null;
  let selected: string | null = null, hovered: string | null = null, filter = 'all', bfilter = 'all';
  const current = () => (mode === 'station' ? 'st-' + STATIONS[station] : mode === 'interior' ? 'room-' + room : mode === 'poi' && poi && SV[poi] ? poi : chapterStill(active));
  const refresh = () => show(current());

  /* ------------------------------------------------------------------------ overlays -- */
  // geometry of the frame: the 16:9 still cover-fitted to the window; on phones it pans to keep the subject in view
  const geo = { left: 0, top: 0, iw: 0, ih: 0, s: 1, ox: 0, oy: 0 };
  const layout = () => {
    const W = innerWidth, H = innerHeight;
    const iw = Math.max(W, (H * 16) / 9), ih = (iw * 9) / 16;
    let left = (W - iw) / 2;
    const name = shown || 'hero', st = SV[name];
    // phones see a narrow slice of the 16:9 still: the aerial views centre on the buildings, the rest on their subject
    if (isMobile() && st) {
      const u = /^(hero|location|st-)/.test(name) ? projector(st)([0, 13, -8]).u : 0.5 + st.off[0];
      left = clamp(W / 2 - u * iw, W - iw, 0);
    }
    Object.assign(geo, { left, top: (H - ih) / 2, iw, ih });
    frame.style.width = `${iw}px`; frame.style.height = `${ih}px`;
  };
  const blockers = () => {
    const out: DOMRect[] = [];
    const panel = document.querySelector(`[data-cam="${active}"] .panel`);
    for (const e of [panel, document.querySelector('.rail')]) { const r = e?.getBoundingClientRect(); if (r && r.width && r.height && r.right > 0 && r.left < innerWidth) out.push(r); }
    return out;
  };
  // window position of a point of the frame (the drift scales the frame about its subject)
  const toWin = (x: number, y: number) => [geo.left + geo.ox + (x - geo.ox) * geo.s, geo.top + geo.oy + (y - geo.oy) * geo.s];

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

  // the apartments: outlines of the units seen from this still (facing it, not behind another building)
  const unitPolys = new Map<string, SVGPolygonElement>();
  const unitTop = new Map<string, [number, number]>();
  const drawUnits = () => {
    svg.replaceChildren(); unitPolys.clear(); unitTop.clear();
    const s = SV[shown];
    if (!s || !shown.startsWith('st-')) return;
    const P = projector(s);
    for (const w of WUNITS) {
      if (dot(w.normal, sub(s.p, w.facade)) <= 0) continue;
      if (occluded(s.p, w.facade, w.building)) continue;
      const m = w.box, pts: [number, number][] = [];
      let ok = true;
      for (const cx of [-0.5, 0.5]) for (const cy of [-0.5, 0.5]) for (const cz of [-0.5, 0.5]) {
        const X = [m[0] * cx + m[4] * cy + m[8] * cz + m[12], m[1] * cx + m[5] * cy + m[9] * cz + m[13], m[2] * cx + m[6] * cy + m[10] * cz + m[14]];
        const q = P(X); if (q.z <= 0) ok = false;
        pts.push([q.u * geo.iw, q.v * geo.ih]);
      }
      if (!ok) continue;
      const hp = hull(pts);
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      poly.setAttribute('points', hp.map((q) => q.map((c) => c.toFixed(1)).join(',')).join(' '));
      poly.dataset.id = w.id;
      poly.addEventListener('pointerenter', () => { hovered = w.id; recolor(); });
      poly.addEventListener('pointerleave', () => { if (hovered === w.id) { hovered = null; recolor(); } });
      poly.addEventListener('click', () => { focusUnit(w.id); hooks.onUnitPicked(w.id); });
      svg.appendChild(poly); unitPolys.set(w.id, poly);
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
    layout();
    const s = SV[shown]; if (!s) return;
    const P = projector(s);
    for (const p of pins) { const q = P(p.h.pos); p.ok = q.z > 0 && q.u > 0.02 && q.u < 0.98 && q.v > 0.04 && q.v < 0.96; p.x = q.u * geo.iw; p.y = q.v * geo.ih; p.el.style.transform = `translate(${p.x - 8}px, ${p.y}px) translateY(-50%)`; }
    for (const m of marks) { const q = P(m.l.pos); m.ok = q.z > 0; m.x = q.u * geo.iw; m.y = q.v * geo.ih; m.el.style.transform = `translate(${m.x}px, ${m.y}px) translate(-50%, -100%)`; }
    for (const h of roomSpots) { const q = P(h.r.hotspot); h.el.style.transform = `translate(${q.u * geo.iw}px, ${q.v * geo.ih}px) translate(-50%, -50%)`; h.el.dataset.ok = String(q.z > 0 && q.u > 0.03 && q.u < 0.97 && q.v > 0.05 && q.v < 0.95); }
    drawUnits();
    ov.classList.remove('is-hidden');
    tick(true);
  };

  /* ---------------------------------------------------------------------------- api -- */
  const focusUnit = (id: string | null) => {
    selected = id;
    // the units face the sea: the south viewpoint shows every one of them
    if (id && (mode !== 'station' || !unitPolys.has(id))) {
      if (mode === 'interior') exitInterior(false);
      goStation(0);
    }
    recolor(); tick(true); // the building pins step aside while a home is picked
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
    // the rooms are stills: no drag-to-look (the hint belongs to the real-time scene)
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
    poi = id; mode = SV[id] ? 'poi' : mode;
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
    hooks.onChapter?.(name);
    refresh();
  };

  /* --------------------------------------------------------------- the scroll, drift -- */
  let lastY = -1, block: DOMRect[] = [];
  function tick(force = false) {
    const y = scrollY;
    if (!force && y === lastY) return;
    lastY = y;
    const name = sectionAt(y);
    if (name !== active) { const prev = active; active = name; onSection(name, prev); }
    // drift: the picture comes ~3 % closer through the chapter, about its subject, tied to the scroll (reversible)
    const s = stops.find((x) => x.name === active);
    const k = s && !reduce && mode === 'scroll' ? clamp((y - s.top + innerHeight * 0.5) / Math.max(1, s.h), 0, 1) : 0;
    const st = SV[shown];
    geo.s = 1 + 0.03 * k;
    geo.ox = st ? (0.5 + st.off[0]) * geo.iw : geo.iw / 2; geo.oy = st ? (0.5 + st.off[1]) * geo.ih : geo.ih / 2;
    frame.style.transformOrigin = `${geo.ox}px ${geo.oy}px`;
    frame.style.transform = `translate(${geo.left}px, ${geo.top}px) scale(${geo.s})`;
    // pins: amenities in their chapters, buildings in the homes chapter, never through the text or the rail
    block = blockers();
    const covered = (wx: number, wy: number) => block.some((b) => wx > b.left - 230 && wx < b.right + 14 && wy > b.top - 24 && wy < b.bottom + 24);
    const kinds = active === 'homes' ? ['building'] : ['amenity', 'parking'];
    const pinsOn = PIN_CHAPTERS.includes(active) && mode !== 'interior' && !(active === 'homes' && selected);
    for (const p of pins) { const [wx, wy] = toWin(p.x, p.y); p.el.classList.toggle('is-on', pinsOn && p.ok && kinds.includes(p.h.kind) && !covered(wx, wy)); }
    const loc = stops.find((x) => x.name === 'location');
    const lp = loc ? clamp((y - loc.top + innerHeight * 0.6) / innerHeight, 0, 1) : 0;
    for (const m of marks) { const [wx, wy] = toWin(m.x, m.y); m.el.classList.toggle('on', shown === 'location' && m.ok && (m.l.home || lp > 0.12 + m.i * 0.14) && !block.some((b) => wx > b.left - 12 && wx < b.right + 12 && wy > b.top - 12 && wy < b.bottom + 40)); }
    for (const h of roomSpots) h.el.classList.toggle('on', mode === 'interior' && !h.el.hidden && h.el.dataset.ok === 'true');
    svg.style.opacity = shown.startsWith('st-') && (active === 'homes' || mode === 'station') ? '1' : '0';
  }
  const loop = () => { tick(); requestAnimationFrame(loop); };
  addEventListener('resize', () => { measure(); overlays(); }, { passive: true });
  new ResizeObserver(() => { measure(); tick(true); }).observe(document.body);

  /* ----------------------------------------------------------------------------- go -- */
  measure();
  hooks.onProgress(0.2);
  active = sectionAt(scrollY);
  await load(chapterStill(active));
  hooks.onProgress(0.7);
  await show(chapterStill(active));
  hooks.onChapter?.(active);
  hooks.onProgress(1);
  stage.classList.add('is-live');
  requestAnimationFrame(loop);
  // then the rest, in the order the visitor meets them; rooms and viewpoints when the browser is idle
  const order = ['hero', 'location', 'st-south', 'inside', 'pool', 'gardens', 'gym', 'parking', 'garage', 'register', 'beach',
    'st-east', 'st-north', 'st-west', 'room-living', 'room-kitchen', 'room-bedroom', 'room-terrace'];
  (async () => { for (const n of order) if (SV[n]) await load(n); })();

  (window as unknown as Record<string, unknown>).__world = {
    state: () => ({ active, shown, mode, station, room, poi, selected, units: unitPolys.size, pinsOn: pins.filter((p) => p.el.classList.contains('is-on')).map((p) => p.h.id), webgl: !!document.querySelector('canvas') }),
  };
  return {
    focusUnit,
    setFilter: (b, bld) => { filter = b; bfilter = bld; recolor(); },
    station: (i) => goStation(i),
    enterInterior: () => enterInterior('living'),
    exitInterior: () => exitInterior(),
    goRoom: (id) => goRoom(id),
    setLighting: () => { /* one light: the evening */ },
    openPoi,
    closePoi: () => closePoi(),
  };
}
