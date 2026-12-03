/* Around the scene: the right-hand rail, set like the title block of a drawing (the chapters, a sun marker beside
   the current one, the live bearing and the homes available), and the scrim that keeps the hero text readable. */
const SECTIONS = ['hero', 'location', 'homes', 'inside', 'amenities', 'register', 'gallery'];
const TITLES = ['Arrival', 'The setting', 'The homes', 'Show apartment', 'Amenities', 'Register', 'Gallery'];
const CARDINAL = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export interface Chrome {
  /** the camera chapter the tour shows (data-cam) */
  setView(chapter: string): void;
  /** camera yaw in radians, as the compass needle reads it */
  setHeading(yaw: number): void;
}

export function setupChrome(): Chrome {
  const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T;
  const html = document.documentElement;
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.rail-nav a'));
  const scrim = $('.scrim');
  const hdgs = Array.from(document.querySelectorAll<HTMLElement>('.rr-hdg'));
  const arrows = Array.from(document.querySelectorAll<SVGElement>('.rr-n'));
  const chName = $('.ts-t');
  const sun = $('.rail-sun');
  const sections = SECTIONS.map((id) => document.getElementById(id));

  /* ---------- chapters: scroll-spy; the sun marker settles beside the current chapter ---------- */
  let idx = -1;
  const place = () => {
    const a = links[Math.max(0, idx)];
    if (a) sun.style.transform = `translateY(${(a.offsetTop + a.offsetHeight / 2).toFixed(1)}px)`;
  };
  const spy = () => {
    let next = 0;
    sections.forEach((el, i) => { if (el && el.getBoundingClientRect().top <= innerHeight * 0.5) next = i; });
    if (next === idx) return;
    idx = next;
    html.dataset.sec = SECTIONS[idx];
    chName.textContent = TITLES[idx];
    links.forEach((a, i) => {
      if (i === idx) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      a.dataset.state = i < idx ? 'past' : i === idx ? 'now' : 'next';
    });
    place();
  };
  let ticking = false;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; spy(); }); } }, { passive: true });
  addEventListener('resize', () => { spy(); place(); });
  spy();
  document.fonts?.ready.then(place);

  /* ---------- mobile: the rail is a drawer ---------- */
  const toggle = $<HTMLButtonElement>('#rail-toggle');
  const setOpen = (on: boolean) => { html.classList.toggle('rail-open', on); toggle.setAttribute('aria-expanded', String(on)); if (on) requestAnimationFrame(place); };
  toggle.addEventListener('click', () => setOpen(!html.classList.contains('rail-open')));
  links.forEach((a) => a.addEventListener('click', () => setOpen(false)));
  $('.rail-cta').addEventListener('click', () => setOpen(false));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && html.classList.contains('rail-open')) { setOpen(false); toggle.focus(); } });

  let lastDeg = -1;
  return {
    setView(chapter) {
      // the chapter panels are opaque plates; only the hero's text sits on the scene and needs the scrim
      scrim.dataset.side = chapter === 'hero' ? 'left' : 'none';
    },
    setHeading(yaw) {
      const deg = ((Math.round((yaw * 180) / Math.PI) % 360) + 360) % 360;
      if (deg === lastDeg) return;
      lastDeg = deg;
      const t = `${String(deg).padStart(3, '0')}° ${CARDINAL[Math.round(deg / 45) % 8]}`;
      hdgs.forEach((el) => (el.textContent = t));
      arrows.forEach((el) => (el.style.transform = `rotate(${-deg}deg)`));
    },
  };
}
