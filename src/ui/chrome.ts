/* Around the scene: the right-hand rail (the chapters), the swell that runs along the bottom at each chapter
   change, and the side scrim that keeps text readable without putting it in a box. No frame, no caption. */
const SECTIONS: [string, string][] = [
  ['hero', 'Arrival'], ['location', 'The setting'], ['homes', 'The homes'], ['inside', 'Show apartment'],
  ['amenities', 'Amenities'], ['register', 'Register'], ['gallery', 'Gallery'],
];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface Chrome {
  /** the camera chapter the tour shows (data-cam) */
  setView(chapter: string): void;
  setHeading(yaw: number): void;
}

export function setupChrome(): Chrome {
  const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T;
  const html = document.documentElement;
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.rail-nav a'));
  const wipe = $('.wipe'), wipeT = $('.wipe-t');
  const scrim = $('.scrim');

  /* ---------- chapters: scroll-spy, viewfinder caption, the wipe ---------- */
  let sec = '';
  const spy = () => {
    let cur = SECTIONS[0][0];
    for (const [id] of SECTIONS) {
      const el = document.getElementById(id);
      if (el && el.getBoundingClientRect().top <= innerHeight * 0.5) cur = id;
    }
    if (cur === sec) return;
    const first = !sec;
    sec = cur;
    html.dataset.sec = cur;
    links.forEach((a) => (a.dataset.sec === cur ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
    const title = SECTIONS.find(([id]) => id === cur)?.[1] ?? '';
    if (first || reduce) return;
    wipeT.textContent = title;
    wipe.classList.remove('go');
    void wipe.offsetWidth; // restart the animation
    wipe.classList.add('go');
  };
  let ticking = false;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; spy(); }); } }, { passive: true });
  addEventListener('resize', spy);
  spy();

  /* ---------- mobile: the rail is a drawer ---------- */
  const toggle = $<HTMLButtonElement>('#rail-toggle');
  const setOpen = (on: boolean) => { html.classList.toggle('rail-open', on); toggle.setAttribute('aria-expanded', String(on)); };
  toggle.addEventListener('click', () => setOpen(!html.classList.contains('rail-open')));
  links.forEach((a) => a.addEventListener('click', () => setOpen(false)));
  $('.rail-cta').addEventListener('click', () => setOpen(false));

  return {
    setView(chapter) {
      // the scrim sits behind whichever side the chapter's text is on (no box behind the text)
      const panel = document.querySelector(`[data-cam="${chapter}"] .panel`);
      const side = chapter === 'hero' ? 'left' : panel?.classList.contains('panel-right') ? 'right' : panel?.classList.contains('panel-form') ? 'centre' : panel ? 'left' : 'none';
      scrim.dataset.side = side;
    },
    setHeading() { /* the bearing caption went with the frame */ },
  };
}
