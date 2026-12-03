import type { TypeId } from '../data/units';

/* Simple, clean architectural floor plans drawn as inline SVG.
   Scale: 1 m = 10 svg units. Sea / terrace at the bottom. */

type Room = [x: number, y: number, w: number, h: number, label: string, fill?: 'wet' | 'day' | 'night'];

interface Plan {
  w: number; // interior width (m)
  d: number; // interior depth (m)
  terraceD: number;
  terraceW?: number;
  rooms: Room[];
}

const PLANS: Record<TypeId, Plan> = {
  '1B': {
    w: 8.4, d: 8.6, terraceD: 2.2,
    rooms: [
      [0, 0, 3.6, 3.6, 'Bedroom', 'night'],
      [3.6, 0, 2.2, 2.4, 'Bath', 'wet'],
      [5.8, 0, 2.6, 3.6, 'Kitchen', 'day'],
      [0, 3.6, 8.4, 5.0, 'Living · dining', 'day'],
    ],
  },
  '2B': {
    w: 10.6, d: 9.4, terraceD: 2.5,
    rooms: [
      [0, 0, 3.4, 3.8, 'Bedroom 2', 'night'],
      [3.4, 0, 2.2, 2.4, 'Bath', 'wet'],
      [5.6, 0, 2.2, 2.4, 'En-suite', 'wet'],
      [7.8, 0, 2.8, 3.8, 'Kitchen', 'day'],
      [0, 3.8, 6.2, 5.6, 'Living · dining', 'day'],
      [6.2, 3.8, 4.4, 5.6, 'Bedroom 1', 'night'],
    ],
  },
  '3B': {
    w: 11.6, d: 10.6, terraceD: 2.9,
    rooms: [
      [0, 0, 3.6, 4.0, 'Bedroom 3', 'night'],
      [3.6, 0, 3.6, 4.0, 'Bedroom 2', 'night'],
      [7.2, 0, 2.2, 2.6, 'Bath', 'wet'],
      [9.4, 0, 2.2, 2.6, 'En-suite', 'wet'],
      [0, 4.0, 6.8, 6.6, 'Living · dining · kitchen', 'day'],
      [6.8, 4.0, 4.8, 6.6, 'Bedroom 1', 'night'],
    ],
  },
  PH: {
    w: 12, d: 11.5, terraceD: 4.2, terraceW: 16,
    rooms: [
      [0, 0, 3.7, 4.2, 'Bedroom 3', 'night'],
      [3.7, 0, 3.7, 4.2, 'Bedroom 2', 'night'],
      [7.4, 0, 2.3, 2.7, 'Bath', 'wet'],
      [9.7, 0, 2.3, 2.7, 'En-suite', 'wet'],
      [0, 4.2, 7.2, 7.3, 'Living · dining · kitchen', 'day'],
      [7.2, 4.2, 4.8, 7.3, 'Principal suite', 'night'],
    ],
  },
};

const FILL = { wet: 'var(--plan-wet)', day: 'var(--plan-day)', night: 'var(--plan-night)' };

export function floorPlanSVG(type: TypeId, title: string): string {
  const p = PLANS[type];
  const S = 10;
  const tw = (p.terraceW ?? p.w) * S;
  const W = Math.max(p.w * S, tw);
  const pad = 12;
  const vbW = W + pad * 2;
  const vbH = (p.d + p.terraceD) * S + pad * 2 + 14;
  const ox = pad + (W - p.w * S) / 2;
  const oy = pad;
  const parts: string[] = [];
  // terrace
  const tx = pad + (W - tw) / 2;
  const ty = oy + p.d * S;
  parts.push(`<rect x="${tx}" y="${ty}" width="${tw}" height="${p.terraceD * S}" fill="url(#hatch)" stroke="var(--plan-line)" stroke-width="0.6" stroke-dasharray="2 2"/>`);
  parts.push(`<text x="${tx + tw / 2}" y="${ty + (p.terraceD * S) / 2 + 3}" class="pl">Terrace</text>`);
  for (const [x, y, w, h, label, f] of p.rooms) {
    parts.push(`<rect x="${ox + x * S}" y="${oy + y * S}" width="${w * S}" height="${h * S}" fill="${FILL[f ?? 'day']}" stroke="var(--plan-line)" stroke-width="1.1"/>`);
    const small = w < 2.6;
    const dims = w >= 3.2; // the measurement fits inside the room
    parts.push(`<text x="${ox + (x + w / 2) * S}" y="${oy + (y + h / 2) * S + 2}" class="pl${small ? ' sm' : ''}">${label}</text>`);
    if (dims) parts.push(`<text x="${ox + (x + w / 2) * S}" y="${oy + (y + h / 2) * S + 10}" class="pl dim">${w.toFixed(1)}×${h.toFixed(1)} m</text>`);
  }
  // outer wall
  parts.push(`<rect x="${ox}" y="${oy}" width="${p.w * S}" height="${p.d * S}" fill="none" stroke="var(--plan-wall)" stroke-width="3"/>`);
  // glazing to terrace
  parts.push(`<line x1="${ox + 6}" y1="${ty}" x2="${ox + p.w * S - 6}" y2="${ty}" stroke="var(--plan-glass)" stroke-width="3"/>`);
  // sea arrow
  const cx = vbW / 2;
  parts.push(`<path d="M${cx - 15} ${vbH - 11}v6.4M${cx - 17.4} ${vbH - 7}l2.4 2.4 2.4-2.4" fill="none" stroke="var(--plan-glass)" stroke-width="0.7" stroke-linecap="round" stroke-linejoin="round"/>`);
  parts.push(`<text x="${cx + 3}" y="${vbH - 5}" class="pl dim">Sea view</text>`);
  return `<svg viewBox="0 0 ${vbW} ${vbH}" role="img" aria-label="${title}" xmlns="http://www.w3.org/2000/svg">
<defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="var(--plan-terrace)"/><line x1="0" y1="0" x2="0" y2="5" stroke="var(--plan-hatch)" stroke-width="1"/></pattern></defs>
${parts.join('\n')}</svg>`;
}
