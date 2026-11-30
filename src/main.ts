import './styles.css';
import { UNITS, BUILDINGS, fmtPrice, floorName, STATUS_LABEL, SHOW_UNIT_ID, type Unit } from './data/units';
import { floorPlanSVG } from './ui/floorplan';

export interface WorldApi {
  focusUnit(id: string | null): void;
  setFilter(beds: string): void;
  enterInterior(): void;
  exitInterior(): void;
  goRoom(id: string): void;
  setLighting(mode: 'day' | 'sunset'): void;
}

export interface AppHooks {
  onUnitPicked(id: string | null): void;
  onInterior(inside: boolean): void;
  onLighting(mode: 'day' | 'sunset'): void;
  onProgress(p: number): void;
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

$$('.filters .chip').forEach((b) =>
  b.addEventListener('click', () => {
    filter = b.dataset.beds!;
    $$('.filters .chip').forEach((c) => {
      const on = c === b;
      c.classList.toggle('is-on', on);
      c.setAttribute('aria-pressed', String(on));
    });
    $$<HTMLTableRowElement>('#unit-rows tr').forEach((tr) => {
      tr.hidden = filter !== 'all' && tr.dataset.beds !== filter;
    });
    world?.setFilter(filter);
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
      ${sold ? '' : `<a class="btn btn-solid" href="#register" data-unit="${u.id}">Register for ${u.id}</a>`}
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

/* ---------- Experience selection ---------- */
const html = document.documentElement;
const base = import.meta.env.BASE_URL;
function loadStills() {
  $$<HTMLImageElement>('img.still[data-src]').forEach((img) => (img.src = base + img.dataset.src!.replace(/^\//, '')));
}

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
  const boot = () => {
    const loader = $('.loader');
    loader.classList.add('on');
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
          onProgress: (p) => {
            loader.style.setProperty('--p', Math.round(p * 100) + '%');
            if (p >= 1) setTimeout(() => loader.classList.remove('on'), 300);
          },
        }),
      )
      .then((api) => {
        world = api;
        $('.light-toggle').hidden = false;
        $$('.lt-opt').forEach((b) => b.addEventListener('click', () => api.setLighting(b.dataset.mode as 'day' | 'sunset')));
        $('#step-inside').addEventListener('click', () => api.enterInterior());
        $('#step-out').addEventListener('click', () => api.exitInterior());
        $$('#rooms [data-room]').forEach((b) => b.addEventListener('click', () => api.goRoom(b.dataset.room!)));
        if (selected) api.focusUnit(selected);
        if (filter !== 'all') api.setFilter(filter);
      })
      .catch((err) => {
        console.error(err);
        loader.classList.remove('on');
        html.classList.replace('webgl', 'no3d');
        loadStills();
      });
  };
  // The first screen (headline, CTA and a still rendered from the 3D scene) is plain HTML.
  // The 3D bundle is only fetched and built when the visitor starts to interact (scroll, tap,
  // key, pointer), or after a few idle seconds for visitors who just watch the hero.
  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    boot();
  };
  const evs = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];
  const kick = () => {
    evs.forEach((ev) => window.removeEventListener(ev, kick));
    go();
  };
  evs.forEach((ev) => addEventListener(ev, kick, { passive: true }));
  const fallback = () => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 2000 }) : go()), 6000);
  if (document.readyState === 'complete') fallback();
  else addEventListener('load', fallback, { once: true });
}

export const SHOW_ID = SHOW_UNIT_ID;

// hero text shade only while at the top
const topFlag = () => document.body.classList.toggle('at-top', scrollY < innerHeight * 0.6);
topFlag();
addEventListener('scroll', topFlag, { passive: true });
