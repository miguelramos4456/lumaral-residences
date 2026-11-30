/* Illustrative data for a FICTIONAL development. Nothing here is a real offer. */

export type Status = 'available' | 'reserved' | 'sold';
export type TypeId = '1B' | '2B' | '3B' | 'PH';
export type BuildingId = 'A' | 'B' | 'C';

export interface UnitType {
  id: TypeId;
  name: string;
  beds: number;
  baths: number;
  interior: number; // m²
  terrace: number; // m²
  basePrice: number; // €
}

export const UNIT_TYPES: Record<TypeId, UnitType> = {
  '1B': { id: '1B', name: 'One-bedroom apartment', beds: 1, baths: 1, interior: 68, terrace: 18, basePrice: 365000 },
  '2B': { id: '2B', name: 'Two-bedroom apartment', beds: 2, baths: 2, interior: 96, terrace: 26, basePrice: 495000 },
  '3B': { id: '3B', name: 'Three-bedroom corner apartment', beds: 3, baths: 2, interior: 124, terrace: 34, basePrice: 645000 },
  PH: { id: 'PH', name: 'Three-bedroom penthouse', beds: 3, baths: 3, interior: 138, terrace: 92, basePrice: 935000 },
};

export interface BuildingDef {
  id: BuildingId;
  name: string;
  x: number;
  z: number;
  rotY: number;
  cols: number; // units per floor
  floors: number;
  aspect: string; // orientation copy
}

export const UNIT_W = 11; // m, width of one unit on the facade
export const BUILDING_D = 14; // m, building depth
export const FLOOR_H = 3.2; // m
export const PLINTH = 0.6; // m
export const TERRACE_D = 3.2; // m

export const BUILDINGS: BuildingDef[] = [
  { id: 'A', name: 'Casa Poniente', x: -50, z: -2, rotY: 0.16, cols: 4, floors: 4, aspect: 'South-west' },
  { id: 'B', name: 'Casa Centro', x: 0, z: -14, rotY: 0, cols: 3, floors: 4, aspect: 'South' },
  { id: 'C', name: 'Casa Levante', x: 50, z: -2, rotY: -0.16, cols: 4, floors: 3, aspect: 'South-east' },
];

export interface Unit {
  id: string; // e.g. "A-2.3"
  index: number; // global index (instance id)
  building: BuildingId;
  floor: number; // 0 = ground
  col: number;
  type: UnitType;
  status: Status;
  price: number;
  aspect: string;
  isShow: boolean;
}

const FLOOR_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor'];
export const floorName = (u: Unit, b = BUILDINGS.find((x) => x.id === u.building)!) =>
  u.floor === b.floors - 1 ? 'Penthouse level' : FLOOR_NAMES[u.floor];

// Deterministic pseudo-random so the demo is the same on every load.
function hash(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export const SHOW_UNIT_ID = 'A-2.2';

function build(): Unit[] {
  const out: Unit[] = [];
  let index = 0;
  for (const b of BUILDINGS) {
    for (let floor = 0; floor < b.floors; floor++) {
      for (let col = 0; col < b.cols; col++) {
        const corner = col === 0 || col === b.cols - 1;
        const top = floor === b.floors - 1;
        let t: TypeId;
        if (b.cols === 3) t = top ? (corner ? '2B' : 'PH') : corner ? '2B' : '1B';
        else t = top ? (corner ? 'PH' : '2B') : corner ? '3B' : '2B';
        const type = UNIT_TYPES[t];
        const premium = 1 + floor * 0.035 + (b.id === 'B' ? 0.02 : 0) + (corner ? 0.015 : 0);
        const price = Math.round((type.basePrice * premium) / 5000) * 5000;
        const id = `${b.id}-${floor}.${col + 1}`;
        const r = hash(index + 3);
        const isShow = id === SHOW_UNIT_ID;
        const status: Status = isShow ? 'available' : r < 0.22 ? 'sold' : r < 0.42 ? 'reserved' : 'available';
        const side = col === 0 ? ' + west corner' : col === b.cols - 1 ? ' + east corner' : '';
        out.push({ id, index, building: b.id, floor, col, type, status, price, aspect: b.aspect + side, isShow });
        index++;
      }
    }
  }
  return out;
}

export const UNITS: Unit[] = build();

export const fmtPrice = (n: number) => '€' + n.toLocaleString('en-GB');
export const STATUS_LABEL: Record<Status, string> = {
  available: 'Available',
  reserved: 'Reserved',
  sold: 'Sold',
};
