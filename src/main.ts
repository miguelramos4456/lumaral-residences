import './styles.css';
import { UNITS, BUILDINGS, fmtPrice, floorName, STATUS_LABEL, SHOW_UNIT_ID, type Unit } from './data/units';
import { floorPlanSVG } from './ui/floorplan';

export interface WorldApi {
  focusUnit(id: string | null): void;
  setFilter(beds: string, building: string): void;
  station(i: number): void;
  enterInterior(): void;
  exitInterior(): void;
  goRoom(id: string): void;
  setLighting(mode: 'day' | 'sunset'): void;
  explore(on: boolean): void;
  openPoi(id: string): void;
  closePoi(): void;
}

export interface AppHooks {
  onUnitPicked(id: string | null): void;
  onInterior(inside: boolean): void;
  onLighting(mode: 'day' | 'sunset'): void;
  onProgress(p: number): void;
  onInfo?(id: string | null): void;
  onStation?(i: number): void;
  onHeading?(yaw: number): void;
  onChapter?(name: string): void;
  onBuildingFilter?(b: string): void;
  onExplore?(active: boolean): void;
}

const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => Array.from(r.querySelectorAll(s)) as T[];

let world: WorldApi | null = null;
let selected: string | null = null;
let filter = 'all';

/* ---------- Unit list (also the keyboard / screen-reader picker) ---------- */
const rows = $('#unit-rows');
const typeShort = (u: Unit) => (u.type.id === 'PH' ? 'Penthouse' : `${u.type.beds} bed`);
rows.innerHTML = UNITS.map(
  (u) => `<tr data-id="${u.id}" data-beds="${u.type.beds}">
  <td><button type="button" data-id="${u.id}" aria-label="${u.id}, ${u.type.name}, ${floorName(u)}, ${STATUS_LABEL[u.status]}${u.status === 'sold' ? '' : ', ' + fmtPrice(u.price)}">${u.id}</button></td>
  <td>${typeShort(u)}</td><td>${u.floor === 0 ? 'G' : u.floor}</td>
  <td class="${u.status === 'sold' ? 'is-sold' : ''}">${u.status === 'sold' ? '·' : fmtPrice(u.price)}</td>
  <td><span class="st"><i class="dot ${u.status}"></i>${STATUS_LABEL[u.status]}</span></td></tr>`,
).join('');
// whole row is clickable for pointer users; the button carries keyboard focus
rows.addEventListener('click', (e) => {
  const tr = (e.target as HTMLElement).closest('tr');
  if (tr) pick(tr.dataset.id!, 'list');
});

let bfilter = 'all';
const applyRowFilter = () => {
  $$<HTMLTableRowElement>('#unit-rows tr').forEach((tr) => {
    tr.hidden = (filter !== 'all' && tr.dataset.beds !== filter) || (bfilter !== 'all' && tr.dataset.id![0] !== bfilter);
  });
};
const setChip = (group: string, value: string) => {
  $$<HTMLButtonElement>(`.filters[data-kind="${group}"] .chip`).forEach((c) => {
    const on = (c.dataset.v ?? c.dataset.beds) === value;
    c.classList.toggle('is-on', on);
    c.setAttribute('aria-pressed', String(on));
  });
};
$$('.filters[data-kind="beds"] .chip').forEach((b) =>
  b.addEventListener('click', () => {
    filter = b.dataset.beds!;
    setChip('beds', filter);
    applyRowFilter();
    world?.setFilter(filter, bfilter);
  }),
);
$$('.filters[data-kind="bld"] .chip').forEach((b) =>
  b.addEventListener('click', () => {
    bfilter = b.dataset.v!;
    setChip('bld', bfilter);
    applyRowFilter();
    world?.setFilter(filter, bfilter);
  }),
);

const detail = $('#unit-detail');
function renderDetail(u: Unit | null) {
  if (!u) {
    detail.hidden = true;
    detail.innerHTML = '';
    return;
  }
  const b = BUILDINGS.find((x) => x.id === u.building)!;
  const sold = u.status === 'sold';
  detail.hidden = false;
  detail.innerHTML = `
    <div class="ud-head"><h3>${u.id}</h3><button type="button" class="ud-close">Back to list</button></div>
    <p class="ud-type">${u.type.name} · ${b.name} · ${floorName(u, b)}</p>
    <div class="ud-grid">
      <div class="ud-plan">${floorPlanSVG(u.type.id, `Floor plan of ${u.type.name}`)}</div>
      <div>
        <span class="status-pill"><i class="dot ${u.status}"></i>${STATUS_LABEL[u.status]}</span>
        <p class="ud-price">${sold ? 'Sold' : fmtPrice(u.price)}</p>
        <dl class="ud-specs">
          <dt>Bedrooms</dt><dd>${u.type.beds}</dd>
          <dt>Bathrooms</dt><dd>${u.type.baths}</dd>
          <dt>Interior</dt><dd>${u.type.interior} m²</dd>
          <dt>Terrace</dt><dd>${u.type.terrace} m²</dd>
          <dt>Aspect</dt><dd>${u.aspect}</dd>
        </dl>
      </div>
    </div>
    <div class="ud-actions">
      ${sold ? '' : `<a class="btn btn-accent" href="#register" data-unit="${u.id}">Register for ${u.id}</a>`}
      ${u.type.id === '2B' && html.classList.contains('webgl') ? `<a class="btn btn-ghost" href="#inside">See the show apartment</a>` : ''}
    </div>`;
  $('.ud-close', detail).addEventListener('click', () => pick(null, 'list'));
  const reg = detail.querySelector<HTMLAnchorElement>('[data-unit]');
  reg?.addEventListener('click', () => {
    ($('#f-unit') as HTMLInputElement).value = u.id;
  });
}

function pick(id: string | null, source: 'list' | '3d') {
  selected = id;
  $$('#unit-rows tr').forEach((tr) => tr.classList.toggle('is-sel', tr.dataset.id === id));
  const u = id ? UNITS.find((x) => x.id === id)! : null;
  renderDetail(u);
  $('.unit-list-wrap').hidden = !!u;
  if (source === 'list') world?.focusUnit(id);
  if (u && source === 'list') detail.querySelector<HTMLElement>('.ud-close')?.focus({ preventScroll: true });
}

/* ---------- Form (demo only) ---------- */
const form = $<HTMLFormElement>('#reg-form');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  let ok = true;
  $$<HTMLInputElement>('input[required]', form).forEach((i) => {
    const valid = i.type === 'checkbox' ? i.checked : i.type === 'email' ? /.+@.+\..+/.test(i.value) : i.value.trim().length > 1;
    i.closest('.field')?.classList.toggle('err', !valid);
    i.setAttribute('aria-invalid', String(!valid));
    if (!valid && ok) i.focus();
    ok = ok && valid;
  });
  const note = $('.form-note', form);
  if (!ok) {
    note.textContent = 'Please add your name, a valid email and tick the consent box.';
    note.classList.remove('ok');
    return;
  }
  note.textContent = 'Thank you. This is a concept demo of a fictional development, so nothing was sent.';
  note.classList.add('ok');
  form.reset();
});


/* ---------- Info card for 3D points of interest ---------- */
const INFO: Record<string, { kicker: string; title: string; text: string; stats: [string, string][]; cta?: [string, string] }> = {
  pool: { kicker: 'Amenity', title: 'Pool & sun deck', text: 'A 25-metre pool lined up with the horizon, oiled-timber deck and shaded loungers, between the three buildings.', stats: [['Length', '25 m'], ['Deck', '870 m²'], ['Heated', 'Apr–Nov']] },
  gardens: { kicker: 'Amenity', title: 'Mediterranean gardens', text: 'Olive groves, lavender and rosemary drifts and palms on low-water planting, with paths down to the beach gate.', stats: [['Gardens', '1.2 ha'], ['Olive trees', '34'], ['Irrigation', 'Drip, recycled']] },
  gym: { kicker: 'Amenity', title: 'Gym pavilion', text: 'A glass-walled pavilion opening onto the garden, with cardio, free weights and a stretching mat.', stats: [['Open', '06:00–23:00'], ['Area', '150 m²']] },
  beach: { kicker: 'Setting', title: 'Beach gate', text: 'A private gate in the sea wall and stone steps straight down to the promenade and the sand.', stats: [['To the sand', '3 min'], ['Promenade', 'At the gate']] },
  parking: { kicker: 'Parking', title: 'Solar car park', text: 'Shaded bays under solar canopies that feed the EV chargers and the communal areas.', stats: [['Spaces', '40 + visitors'], ['EV chargers', '12 × 7 kW'], ['Solar', '96 kWp']], cta: ['See the garage', 'garage'] },
  garage: { kicker: 'Parking', title: 'Private garage', text: 'Gated underground garage under the gardens, with storage lockers and a lift to every floor.', stats: [['Access', 'Gated ramp'], ['Lockers', 'One per home'], ['Lift', 'To every floor']] },
};
const card = $('#info-card');
function showInfo(id: string | null) {
  if (!id) { card.hidden = true; return; }
  let d = INFO[id];
  if (id.startsWith('bld-')) {
    const bid = id.slice(4);
    const b = BUILDINGS.find((x) => x.id === bid)!;
    const homes = UNITS.filter((u) => u.building === bid);
    const avail = homes.filter((u) => u.status === 'available');
    const from = Math.min(...avail.map((u) => u.price));
    d = { kicker: `Building ${bid}`, title: b.name, text: `${b.floors} floors of ${b.aspect.toLowerCase()}-facing homes, every one with a terrace towards the sea.`, stats: [['Homes', String(homes.length)], ['Available', String(avail.length)], ['From', avail.length ? fmtPrice(from) : '·']], cta: ['View the homes', '#homes'] };
  }
  if (!d) { card.hidden = true; return; }
  $('.ic-kicker', card).textContent = d.kicker;
  $('.ic-title', card).textContent = d.title;
  $('.ic-text', card).textContent = d.text;
  $('.ic-stats', card).innerHTML = d.stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  const act = $('.ic-actions', card);
  act.innerHTML = '';
  if (d.cta) {
    const [label, target] = d.cta;
    const a = document.createElement(target.startsWith('#') ? 'a' : 'button');
    a.className = 'btn btn-accent btn-sm';
    a.textContent = label;
    if (a instanceof HTMLAnchorElement) a.href = target;
    else a.addEventListener('click', () => world?.openPoi(target));
    act.appendChild(a);
  }
  card.hidden = false;
}
$('.ic-close', card).addEventListener('click', () => world?.closePoi());


/* ---------- Chapter panels: appear in place (no scroll-in), react to the cursor ---------- */
function setupPanels() {
  const panels = $$<HTMLElement>('main [data-cam] .panel');
  // split headings into masked words for a line-by-line rise
  panels.forEach((panel) => {
    panel.querySelectorAll<HTMLElement>(':scope > h2, :scope > h3, .picker-head > h2').forEach((h) => {
      if (h.dataset.split) return;
      h.dataset.split = '1';
      const words = h.textContent!.trim().split(/\s+/);
      h.setAttribute('aria-label', h.textContent!.trim());
      h.innerHTML = words.map((wd, i) => `<span class="w" aria-hidden="true"><span style="--wi:${i}">${wd}</span></span>`).join(' ');
    });
    Array.from(panel.children).forEach((c, i) => (c as HTMLElement).style.setProperty('--i', String(i)));
  });
  // which chapter is on screen: the one whose band crosses the middle of the viewport
  let current: HTMLElement | null = null;
  const pick = () => {
    const mid = innerHeight * 0.5;
    let next: HTMLElement | null = null;
    for (const panel of panels) {
      const host = panel.closest<HTMLElement>('[data-cam]')!;
      const r = host.getBoundingClientRect();
      if (r.top < mid && r.bottom > mid + innerHeight * 0.15) next = panel;
    }
    if (next !== current) {
      current?.classList.remove('is-shown');
      next?.classList.add('is-shown');
      current = next;
    }
  };
  let ticking = false;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; pick(); }); } }, { passive: true });
  addEventListener('resize', pick);
  pick();
  // subtle 3D tilt + sheen that follows the cursor (desktop only)
  if (matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    panels.filter((p) => !p.matches('.picker, .panel-form')).forEach((panel) => {
      panel.addEventListener('pointermove', (e) => {
        const r = panel.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        panel.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
        panel.style.setProperty('--my', (y * 100).toFixed(1) + '%');
        panel.style.setProperty('--rx', ((0.5 - y) * 3).toFixed(2) + 'deg');
        panel.style.setProperty('--ry', ((x - 0.5) * 4).toFixed(2) + 'deg');
      });
      panel.addEventListener('pointerleave', () => { panel.style.setProperty('--rx', '0deg'); panel.style.setProperty('--ry', '0deg'); });
    });
  }
}

/* ---------- Experience selection ---------- */
const html = document.documentElement;
const base = import.meta.env.BASE_URL;
function loadStills() {
  $$<HTMLImageElement>('img[data-src]').forEach((img) => (img.src = base + img.dataset.src!.replace(/^\//, '')));
}

const intro = $('#intro');
const enterBtn = $<HTMLButtonElement>('#enter');
const needle = $<SVGGElement>('.cmp-needle');
let currentStation = 0;
const enterLabel = $('.enter-label', intro);
const liftIntro = () => {
  html.classList.remove('is-loading');
  html.classList.add('is-ready');
  setTimeout(() => intro.setAttribute('hidden', ''), 1800);
};

if (html.classList.contains('no3d')) {
  loadStills();
  if (html.classList.contains('can3d')) {
    // reduced-motion visitor with WebGL: offer the 3D, never force it
    const a = document.createElement('a');
    a.className = 'btn btn-ghost';
    a.href = '?3d=1';
    a.textContent = 'Load the interactive 3D tour';
    $('.cta-row').appendChild(a);
  }
} else {
  const steps = ['Preparing the residences', 'Laying the terraces', 'Planting the gardens', 'Filling the pool', 'Setting the evening light'];
  const boot = () => {
    html.classList.add('is-loading');
    enterBtn.setAttribute('aria-disabled', 'true');
    enterLabel.textContent = 'Preparing the residences';
    import('./scene/world')
      .then(({ startWorld }) =>
        startWorld({
          onUnitPicked: (id) => pick(id, '3d'),
          onInterior: (inside) => {
            $('#rooms').hidden = !inside;
            $('#step-inside').hidden = inside;
            $('.look-hint').hidden = !inside;
          },
          onLighting: (mode) => {
            $('.light-toggle').dataset.mode = mode;
            $$('.lt-opt').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
          },
          onInfo: (id) => showInfo(id),
          onStation: (i) => {
            currentStation = i < 0 ? 0 : i;
            $$<HTMLButtonElement>('.st-item').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.st! === i)));
          },
          onHeading: (yaw) => { needle.style.transform = `rotate(${(-yaw * 180) / Math.PI}deg)`; },
          onChapter: (name) => {
            const on = name === 'homes';
            $('#stations').hidden = !on;
            $('#compass').hidden = !on;
          },
          onBuildingFilter: (bld) => {
            bfilter = bld;
            setChip('bld', bld);
            applyRowFilter();
          },
          onExplore: (on) => {
            html.classList.toggle('is-exploring', on);
            $('#explore-hud').hidden = !on;
            $('#explore-btn').setAttribute('aria-pressed', String(on));
            // hidden chapter content must not stay keyboard-focusable while exploring
            ($('#main') as HTMLElement & { inert: boolean }).inert = on;
            if (on) $<HTMLButtonElement>('#explore-exit').focus({ preventScroll: true });
            else $<HTMLButtonElement>('#explore-btn').focus({ preventScroll: true });
          },
          onProgress: (p) => {
            enterBtn.style.setProperty('--p', p.toFixed(3));
            enterLabel.textContent = `${steps[Math.min(steps.length - 1, Math.floor(p * steps.length))]} · ${Math.round(p * 100)}%`;
          },
        }),
      )
      .then((api) => {
        world = api;
        setupPanels();
        liftIntro();
        $('.light-toggle').hidden = false;
        const eb = $('#explore-btn');
        eb.hidden = false;
        eb.addEventListener('click', () => api.explore(!html.classList.contains('is-exploring')));
        $('#hero-explore').addEventListener('click', () => api.explore(true));
        $('#explore-exit').addEventListener('click', () => api.explore(false));
        $$('.lt-opt').forEach((b) => b.addEventListener('click', () => api.setLighting(b.dataset.mode as 'day' | 'sunset')));
        $('#step-inside').addEventListener('click', () => api.enterInterior());
        $('#step-out').addEventListener('click', () => api.exitInterior());
        $$('#rooms [data-room]').forEach((b) => b.addEventListener('click', () => api.goRoom(b.dataset.room!)));
        if (selected) api.focusUnit(selected);
        if (filter !== 'all' || bfilter !== 'all') api.setFilter(filter, bfilter);
        // viewpoint strip + compass
        $$<HTMLButtonElement>('.st-item').forEach((b) => b.addEventListener('click', () => api.station(+b.dataset.st!)));
        $$<HTMLButtonElement>('.st-arrow').forEach((b) => b.addEventListener('click', () => api.station(currentStation + +b.dataset.dir!)));
        $('#compass').addEventListener('click', () => api.station(0));
      })
      .catch((err) => {
        console.error(err);
        html.classList.replace('webgl', 'no3d');
        loadStills();
        liftIntro();
      });
  };
  // The intro (brand + Enter) is plain HTML and paints immediately. The 3D bundle is fetched and built
  // only when the visitor engages: the Enter button or any scroll, tap or key press.
  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    boot();
  };
  enterBtn.addEventListener('click', go);
  // capture mode (renders the gallery stills) starts straight away
  if (/[?&]shot=/.test(location.search)) go();
  // only intentional engagement starts the 3D: pointer, wheel, touch, or a navigation key (not Tab)
  const evs = ['pointerdown', 'wheel', 'touchstart', 'keydown'];
  const navKeys = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'End', 'Home', 'Enter']);
  const kick = (e: Event) => {
    if (e.type === 'keydown' && !navKeys.has((e as KeyboardEvent).key)) return;
    evs.forEach((ev) => window.removeEventListener(ev, kick));
    go();
  };
  evs.forEach((ev) => addEventListener(ev, kick, { passive: true }));

}

export const SHOW_ID = SHOW_UNIT_ID;
