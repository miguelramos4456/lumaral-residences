import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type RoomId = 'living' | 'kitchen' | 'bedroom' | 'terrace';

export interface InteriorRoom {
  id: RoomId;
  label: string;
  eye: THREE.Vector3;
  lookAt: THREE.Vector3;
  hotspot: THREE.Vector3;
}

export interface Interior {
  group: THREE.Group;
  rooms: InteriorRoom[];
  furniture: FurnitureSlot[];
  materials: Record<MaterialKey, THREE.MeshStandardMaterial>;
  setEvening(t: number): void;
  dispose(): void;
}

export interface FurnitureSlot {
  file: string;
  id: string;
  position: THREE.Vector3;
  rotationY: number;
  size: THREE.Vector3;
  object: THREE.Object3D;
}

type MaterialKey = 'wall' | 'oak' | 'travertine' | 'linen' | 'terracotta' |
  'olive' | 'brass' | 'bronze' | 'charcoal' | 'glow' | 'glass';

export function buildInterior(): Interior {
  const group = new THREE.Group();
  group.name = 'Mediterranean show apartment';
  const palette = {
    wall: 0xF3EDE4, oak: 0xC89F72, travertine: 0xE6D8C3,
    linen: 0xD9CBB5, terracotta: 0xC2643D, olive: 0x6F7A4A,
    brass: 0xB8935A, bronze: 0x3A322B, charcoal: 0x55504A,
  };
  const materials: Record<MaterialKey, THREE.MeshStandardMaterial> = {
    wall: new THREE.MeshStandardMaterial({ color: palette.wall, roughness: 0.96 }),
    oak: new THREE.MeshStandardMaterial({ color: palette.oak, roughness: 0.85 }),
    travertine: new THREE.MeshStandardMaterial({ color: palette.travertine, roughness: 0.92 }),
    linen: new THREE.MeshStandardMaterial({ color: palette.linen, roughness: 1 }),
    terracotta: new THREE.MeshStandardMaterial({ color: palette.terracotta, roughness: 0.88 }),
    olive: new THREE.MeshStandardMaterial({ color: palette.olive, roughness: 0.92 }),
    brass: new THREE.MeshStandardMaterial({ color: palette.brass, metalness: 0.55, roughness: 0.42 }),
    bronze: new THREE.MeshStandardMaterial({ color: palette.bronze, metalness: 0.3, roughness: 0.65 }),
    charcoal: new THREE.MeshStandardMaterial({ color: palette.charcoal, roughness: 0.96 }),
    glow: new THREE.MeshStandardMaterial({ color: 0xFFF0CF, emissive: 0xFFBD70, emissiveIntensity: 0 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xA9BAC0, transparent: true, opacity: 0.12, depthWrite: false,
      metalness: 0, roughness: 0.08, side: THREE.DoubleSide,
    }),
  };
  const fixedBatches = new Map<MaterialKey, THREE.BufferGeometry[]>();
  let batches = fixedBatches;
  const furniture: FurnitureSlot[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];
  let artworkTexture: THREE.CanvasTexture | undefined;

  function add(key: MaterialKey, geometry: THREE.BufferGeometry, x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0): void {
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1),
    );
    geometry.applyMatrix4(matrix);
    const list = batches.get(key) ?? [];
    list.push(geometry);
    batches.set(key, list);
  }
  function box(key: MaterialKey, x: number, y: number, z: number,
    w: number, h: number, d: number, ry = 0): void {
    add(key, new THREE.BoxGeometry(w, h, d), x, y, z, 0, ry);
  }
  function cylinder(key: MaterialKey, x: number, y: number, z: number,
    rt: number, rb: number, h: number, sides = 10, rz = 0): void {
    add(key, new THREE.CylinderGeometry(rt, rb, h, sides), x, y, z, 0, 0, rz);
  }
  function sphere(key: MaterialKey, x: number, y: number, z: number,
    sx: number, sy: number, sz: number): void {
    const g = new THREE.SphereGeometry(1, 7, 5);
    g.scale(sx, sy, sz);
    add(key, g, x, y, z);
  }
  function rod(key: MaterialKey, a: THREE.Vector3, b: THREE.Vector3, radius: number): void {
    const delta = new THREE.Vector3().subVectors(b, a);
    const g = new THREE.CylinderGeometry(radius, radius, delta.length(), 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), delta.normalize(),
    ));
    add(key, g, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  }
  function legs(key: MaterialKey, x: number, z: number, w: number, d: number,
    top: number, thickness = 0.055): void {
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
      box(key, x + dx * w / 2, top / 2, z + dz * d / 2,
        thickness, top, thickness);
    }
  }
  function planter(x: number, z: number, tall = false): void {
    const base = tall ? 0.56 : 0.38;
    cylinder('terracotta', x, base / 2, z, tall ? 0.25 : 0.21, tall ? 0.19 : 0.17, base, 9);
    cylinder('charcoal', x, base + 0.008, z, tall ? 0.22 : 0.18, tall ? 0.22 : 0.18, 0.018, 9);
    const height = tall ? 1.55 : 0.65;
    rod('bronze', new THREE.Vector3(x, base, z), new THREE.Vector3(x, base + height, z), 0.025);
    for (let i = 0; i < (tall ? 9 : 6); i++) {
      const angle = i * 2.399;
      const level = base + height * (0.43 + (i % 4) * 0.12);
      const spread = tall ? 0.35 : 0.21;
      const ex = x + Math.cos(angle) * spread;
      const ez = z + Math.sin(angle) * spread;
      rod('bronze', new THREE.Vector3(x, level - 0.18, z),
        new THREE.Vector3(ex, level, ez), 0.012);
      sphere('olive', ex, level + 0.08, ez,
        tall ? 0.24 : 0.15, tall ? 0.16 : 0.12, tall ? 0.19 : 0.13);
    }
  }
  function chair(x: number, z: number, direction = 0, outdoor = false): void {
    const k: MaterialKey = outdoor ? 'travertine' : 'oak';
    const seat: MaterialKey = outdoor ? 'linen' : 'linen';
    const c = Math.cos(direction), s = Math.sin(direction);
    const put = (key: MaterialKey, dx: number, y: number, dz: number,
      w: number, h: number, d: number): void => {
      box(key, x + dx * c + dz * s, y, z - dx * s + dz * c, w, h, d, direction);
    };
    put(seat, 0, 0.47, 0, 0.48, 0.08, 0.48);
    put(k, 0, 0.81, 0.23, 0.48, 0.65, 0.055);
    for (const dx of [-0.2, 0.2]) for (const dz of [-0.2, 0.2]) {
      put(k, dx, 0.23, dz, 0.045, 0.46, 0.045);
    }
  }
  function lamp(x: number, z: number, tableY: number): void {
    cylinder('brass', x, tableY + 0.025, z, 0.11, 0.11, 0.05, 10);
    cylinder('brass', x, tableY + 0.2, z, 0.015, 0.015, 0.32, 8);
    cylinder('glow', x, tableY + 0.39, z, 0.11, 0.17, 0.22, 12);
  }

  function mergeBatch(target: THREE.Group, source: Map<MaterialKey, THREE.BufferGeometry[]>): void {
    for (const [key, pieces] of source) {
      const merged = mergeGeometries(pieces, false);
      for (const part of pieces) part.dispose();
      if (!merged) throw new Error(`Could not merge interior ${key} geometry`);
      ownedGeometries.push(merged);
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.name = key;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      target.add(mesh);
    }
  }

  function piece(id: string, file: string, build: () => void, rotationY = 0): void {
    const pieceBatches = new Map<MaterialKey, THREE.BufferGeometry[]>();
    batches = pieceBatches;
    try { build(); } finally { batches = fixedBatches; }
    const object = new THREE.Group();
    object.name = id;
    mergeBatch(object, pieceBatches);
    object.updateMatrixWorld(true);
    const worldBox = new THREE.Box3().setFromObject(object);
    const pivot = new THREE.Vector3(
      (worldBox.min.x + worldBox.max.x) / 2, worldBox.min.y,
      (worldBox.min.z + worldBox.max.z) / 2,
    );
    // Undo the presentation rotation before measuring the GLB's local frame.
    const inverse = new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z)
      .premultiply(new THREE.Matrix4().makeRotationY(-rotationY))
      .premultiply(new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z));
    for (const child of object.children) {
      if (child instanceof THREE.Mesh) child.geometry.applyMatrix4(inverse);
    }
    object.updateMatrixWorld(true);
    const localBox = new THREE.Box3().setFromObject(object);
    const localCenter = new THREE.Vector3(
      (localBox.min.x + localBox.max.x) / 2, localBox.min.y,
      (localBox.min.z + localBox.max.z) / 2,
    );
    for (const child of object.children) {
      if (child instanceof THREE.Mesh) child.geometry.translate(-localCenter.x, -localCenter.y, -localCenter.z);
    }
    const position = localCenter.clone().sub(pivot).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotationY).add(pivot);
    object.position.copy(position);
    object.rotation.y = rotationY;
    group.add(object);
    furniture.push({ id, file, position: position.clone(), rotationY, size: localBox.getSize(new THREE.Vector3()), object });
  }

  // Shell: solid inward-facing box surfaces provide opaque outside occlusion.
  box('oak', 0, -0.13, 0, 10.6, 0.26, 13);
  box('travertine', 0, -0.125, 8, 10.6, 0.25, 3);
  box('wall', 0, 1.5, -6.56, 10.6, 3, 0.12);
  box('wall', -5.36, 1.5, 0, 0.12, 3, 13);
  box('wall', 5.36, 1.5, 0, 0.12, 3, 13);
  box('wall', 0, 3.055, 0, 10.6, 0.11, 13);
  // Skirting and a continuous dark ceiling shadow gap.
  box('wall', 0, 0.055, -6.46, 10.4, 0.11, 0.04);
  for (const x of [-5.23, 5.23]) {
    box('wall', x, 0.055, 0, 0.045, 0.11, 12.9);
    box('bronze', x, 2.96, 0, 0.018, 0.018, 12.9);
  }
  box('bronze', 0, 2.96, -6.45, 10.4, 0.018, 0.018);

  // Full height glazed front; the -2.8..-0.4 span is the sliding opening.
  box('bronze', 0, 2.985, 6.5, 10.6, 0.035, 0.055);
  box('bronze', 0, 0.025, 6.5, 10.6, 0.05, 0.055);
  for (const x of [-5.28, -3.65, -2.8, -0.4, 0.9, 2.6, 4.3, 5.28]) {
    box('bronze', x, 1.5, 6.5, 0.032, 3, 0.045);
  }
  for (const [a, b] of [[-5.28, -3.65], [-3.65, -2.8], [-0.4, 0.9],
    [0.9, 2.6], [2.6, 4.3], [4.3, 5.28]]) {
    box('glass', (a + b) / 2, 1.5, 6.505, b - a - 0.045, 2.93, 0.012);
  }
  // Bedroom partition, with a clear 1 m opening at z 1.05..2.05.
  box('wall', 0.9, 1.5, 4.29, 0.12, 3, 4.42);
  box('wall', 0.9, 2.59, 1.55, 0.12, 0.82, 1.04);
  box('bronze', 0.9, 2.16, 1.55, 0.14, 0.035, 1.05);
  // Bedroom wardrobe return wall.
  box('wall', 3.75, 1.5, 0.94, 3.1, 3, 0.12);
  // Closed bathroom/utility box; doorway faces the dining area.
  box('wall', 2.58, 1.5, -4.48, 0.12, 3, 4.05);
  box('wall', 4.63, 1.5, -2.46, 1.48, 3, 0.12);
  box('wall', 2.98, 1.5, -2.46, 0.8, 3, 0.12);
  box('wall', 3.7, 2.61, -2.46, 0.65, 0.78, 0.12);
  box('bronze', 3.69, 1.08, -2.48, 0.63, 2.14, 0.045);
  sphere('brass', 3.92, 1.03, -2.53, 0.028, 0.028, 0.028);

  // Living room: broad low sofa with a chaise toward the glass.
  piece('sofa', 'sofa.glb', () => {
    box('linen', -2.58, 0.39, 3.83, 3.15, 0.25, 1.05);
    box('linen', -4.02, 0.55, 4.5, 0.78, 0.25, 2.35);
    box('linen', -2.58, 0.78, 3.35, 3.15, 0.72, 0.2);
    box('linen', -4.14, 0.63, 3.83, 0.18, 0.65, 1.12);
    box('linen', -1.02, 0.63, 3.83, 0.18, 0.65, 1.12);
    box('terracotta', -3.31, 0.68, 3.73, 0.45, 0.13, 0.44, 0.2);
    box('terracotta', -1.72, 0.68, 3.73, 0.44, 0.13, 0.43, -0.15);
  });
  piece('living-rug', 'rug.glb', () => {
    cylinder('linen', -2.05, 0.018, 5.12, 1.42, 1.42, 0.035, 24);
  });
  piece('coffee-table', 'coffee-table.glb', () => {
    box('travertine', -2.07, 0.39, 5.13, 1.35, 0.105, 0.68);
    box('travertine', -2.56, 0.19, 5.13, 0.13, 0.34, 0.53);
    box('travertine', -1.58, 0.19, 5.13, 0.13, 0.34, 0.53);
  });
  piece('sideboard', 'sideboard.glb', () => {
    box('oak', -4.88, 0.37, 1.96, 0.42, 0.55, 2.18);
    box('bronze', -4.62, 1.35, 1.97, 0.035, 0.94, 1.57);
  });
  piece('armchair', 'armchair.glb', () => {
    box('linen', -0.23, 0.47, 4.79, 0.74, 0.22, 0.75, -0.3);
    box('linen', -0.09, 0.78, 4.48, 0.7, 0.63, 0.18, -0.3);
  }, -0.3);
  piece('floor-lamp', 'floor-lamp.glb', () => {
    cylinder('brass', -4.65, 0.035, 4.98, 0.22, 0.22, 0.04);
    cylinder('brass', -4.65, 0.81, 4.98, 0.018, 0.018, 1.55);
    cylinder('glow', -4.65, 1.67, 4.98, 0.24, 0.35, 0.26, 12);
  });
  piece('living-olive-tree', 'potted-olive-tree.glb', () => planter(-4.76, 5.8, true));
  // Frame around a small canvas-drawn sun and sea abstract.
  piece('framed-artwork', '', () => {
    box('bronze', -5.22, 1.73, 2.45, 0.035, 1.11, 1.33);
    box('travertine', -5.19, 1.73, 2.45, 0.015, 1.02, 1.24);
  });

  // Bedroom: bed axis runs away from the upholstered partition headboard.
  piece('bed', 'bed.glb', () => {
    box('linen', 1.29, 0.79, 4.16, 0.26, 1.12, 2.67);
    box('oak', 2.61, 0.25, 4.16, 2.55, 0.37, 2.2);
    box('linen', 2.62, 0.53, 4.16, 2.52, 0.23, 2.18);
    box('wall', 2.65, 0.69, 4.16, 2.33, 0.13, 2.02);
    for (const z of [3.57, 4.72]) {
      box('linen', 1.88, 0.8, z, 0.49, 0.12, 0.72);
    }
  });
  for (const [index, z] of [2.53, 5.77].entries()) {
    piece(`nightstand-${index + 1}`, 'nightstand.glb', () => {
      box('oak', 1.54, 0.48, z, 0.54, 0.11, 0.42);
      box('oak', 1.54, 0.24, z, 0.42, 0.4, 0.32);
    });
    piece(`table-lamp-${index + 1}`, 'table-lamp.glb', () => lamp(1.53, z, 0.54));
  }
  piece('bed-bench', 'bed-bench.glb', () => {
    box('oak', 4.47, 0.42, 4.15, 0.56, 0.13, 1.65);
    legs('oak', 4.47, 4.15, 0.43, 1.45, 0.35, 0.06);
  });
  box('oak', 3.75, 1.45, 1.25, 2.85, 2.8, 0.52);
  for (const x of [2.88, 3.75, 4.62]) {
    box('wall', x, 1.45, 1.54, 0.8, 2.64, 0.025);
    box('brass', x + 0.29, 1.43, 1.565, 0.014, 0.18, 0.02);
  }
  piece('bedroom-rug', 'rug.glb', () => {
    cylinder('linen', 3.24, 0.018, 4.11, 1.19, 1.19, 0.035, 24);
  });

  // Kitchen back run and island.
  box('wall', -1.38, 0.43, -5.94, 6.65, 0.86, 0.61);
  box('travertine', -1.38, 0.91, -5.94, 6.68, 0.09, 0.67);
  for (const x of [-4.55, -3.72, -2.89, -2.06, -1.23, -0.4, 0.43, 1.26]) {
    box('bronze', x, 0.44, -5.625, 0.012, 0.72, 0.014);
    box('brass', x + 0.32, 0.55, -5.605, 0.16, 0.013, 0.012);
  }
  box('wall', 1.85, 1.45, -6.06, 0.76, 2.9, 0.72);
  box('bronze', 1.85, 1.21, -5.686, 0.55, 0.75, 0.015);
  box('charcoal', 1.85, 1.23, -5.67, 0.42, 0.59, 0.014);
  box('brass', 1.85, 0.92, -5.65, 0.31, 0.015, 0.014);
  box('oak', -2.48, 1.65, -6.18, 2.08, 0.06, 0.35);
  for (const x of [-3.2, -2.35, -1.55]) {
    cylinder('travertine', x, 1.78, -6.12, 0.09, 0.1, 0.2, 10);
  }
  box('wall', 0.1, 0.43, -3.87, 2.55, 0.86, 0.93);
  box('travertine', 0.1, 0.91, -3.87, 2.68, 0.095, 1.04);
  for (const [index, x] of [-0.72, 0.08, 0.88].entries()) {
    piece(`bar-stool-${index + 1}`, 'bar-stool.glb', () => {
      cylinder('oak', x, 0.68, -3.04, 0.23, 0.23, 0.065, 12);
      cylinder('brass', x, 0.36, -3.04, 0.022, 0.022, 0.61, 8);
      cylinder('brass', x, 0.04, -3.04, 0.15, 0.15, 0.025, 10);
    });
    piece(`pendant-light-${index + 1}`, 'pendant-light.glb', () => {
      cylinder('brass', x, 2.85, -3.87, 0.018, 0.018, 0.36, 7);
      cylinder('brass', x, 2.57, -3.87, 0.19, 0.08, 0.2, 12);
      sphere('glow', x, 2.43, -3.87, 0.085, 0.085, 0.085);
    });
  }
  // Dining set, clear of the kitchen camera position.
  piece('dining-set', 'dining-set.glb', () => {
    box('oak', -2.35, 0.75, -0.84, 2.22, 0.085, 0.92);
    legs('oak', -2.35, -0.84, 1.9, 0.7, 0.7, 0.07);
    for (const x of [-3.07, -2.35, -1.63]) {
      chair(x, -1.62, 0);
      chair(x, -0.06, Math.PI);
    }
    cylinder('travertine', -2.37, 0.87, -0.84, 0.19, 0.13, 0.15, 12);
  });
  piece('dining-planter', 'terrace-planter.glb', () => planter(1.78, -1.3));

  // Terrace balustrade, loungers, café setting and planting.
  piece('terrace-rug', 'rug.glb', () => {
    box('linen', -1.58, 0.021, 8.12, 2.14, 0.04, 1.45);
  });
  for (const [index, x] of [-3.9, -2.78].entries()) {
    piece(`sun-lounger-${index + 1}`, 'sun-lounger.glb', () => {
      box('oak', x, 0.24, 7.78, 0.77, 0.14, 1.75);
      box('linen', x, 0.34, 7.87, 0.72, 0.09, 1.48);
      box('oak', x, 0.49, 7.17, 0.77, 0.43, 0.11, -0.3);
      box('linen', x, 0.53, 7.13, 0.7, 0.36, 0.08, -0.3);
      legs('oak', x, 7.8, 0.64, 1.56, 0.17, 0.06);
    });
  }
  piece('bistro-set', 'bistro-set.glb', () => {
    cylinder('travertine', 2.6, 0.73, 8.02, 0.42, 0.42, 0.065, 16);
    cylinder('brass', 2.6, 0.36, 8.02, 0.035, 0.035, 0.69, 8);
    cylinder('brass', 2.6, 0.025, 8.02, 0.25, 0.25, 0.04, 12);
    chair(1.7, 8.02, Math.PI / 2, true);
    chair(3.5, 8.02, -Math.PI / 2, true);
  });
  for (const [index, [x, z, tall]] of ([
    [-4.78, 8.86, true], [0.23, 8.89, false], [4.79, 8.83, true],
  ] as const).entries()) {
    piece(`terrace-planter-${index + 1}`, 'terrace-planter.glb', () => planter(x, z, tall));
  }
  box('bronze', 0, 0.03, 9.49, 10.6, 0.06, 0.035);
  box('glass', 0, 0.56, 9.5, 10.48, 1.05, 0.012);
  for (const x of [-5.29, 5.29]) {
    box('glass', x, 0.56, 8.0, 0.012, 1.05, 2.98);
  }

  // Recessed ceiling discs share the glow batch with the decorative lamps.
  for (const x of [-3.85, -1.45, 1.2, 3.8]) {
    for (const z of [-4.7, -1.35, 2.65, 5.35]) {
      cylinder('bronze', x, 2.988, z, 0.095, 0.095, 0.012, 10);
      cylinder('glow', x, 2.978, z, 0.072, 0.072, 0.012, 10);
    }
  }

  mergeBatch(group, fixedBatches);

  // One small browser-generated artwork is the only texture in the scene.
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#eee4d2';
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = '#d5b799';
      ctx.fillRect(0, 148, 256, 108);
      ctx.fillStyle = '#c2643d';
      ctx.beginPath();
      ctx.arc(173, 98, 48, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a4b0a0';
      ctx.beginPath();
      ctx.moveTo(0, 163);
      ctx.bezierCurveTo(75, 128, 145, 188, 256, 145);
      ctx.lineTo(256, 256);
      ctx.lineTo(0, 256);
      ctx.fill();
      ctx.strokeStyle = '#f7eee0';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 191);
      ctx.bezierCurveTo(75, 165, 151, 221, 256, 178);
      ctx.stroke();
      artworkTexture = new THREE.CanvasTexture(canvas);
      artworkTexture.colorSpace = THREE.SRGBColorSpace;
      const artMaterial = new THREE.MeshBasicMaterial({ map: artworkTexture, side: THREE.DoubleSide });
      extraMaterials.push(artMaterial);
      const artGeometry = new THREE.PlaneGeometry(1.17, 0.95);
      ownedGeometries.push(artGeometry);
      const art = new THREE.Mesh(artGeometry, artMaterial);
      art.position.set(-5.175, 1.73, 2.45);
      art.rotation.y = Math.PI / 2;
      art.castShadow = false;
      art.receiveShadow = false;
      const artwork = furniture.find(slot => slot.id === 'framed-artwork');
      if (artwork) {
        art.position.sub(artwork.position);
        artwork.object.add(art);
      }
    }
  }

  const rooms: InteriorRoom[] = [
    { id: 'living', label: 'Living room', eye: new THREE.Vector3(1.4, 1.68, -2.9),
      lookAt: new THREE.Vector3(-2.6, 1.15, 5.6), hotspot: new THREE.Vector3(-2.35, 1.2, 4.45) },
    { id: 'kitchen', label: 'Kitchen & dining', eye: new THREE.Vector3(-0.95, 1.6, 1.6),
      lookAt: new THREE.Vector3(0.1, 1.03, -5.65), hotspot: new THREE.Vector3(-0.2, 1.2, -3.7) },
    { id: 'bedroom', label: 'Bedroom', eye: new THREE.Vector3(4.7, 1.65, 1.5),
      lookAt: new THREE.Vector3(2.0, 0.85, 6.4), hotspot: new THREE.Vector3(3.13, 1.2, 4.42) },
    { id: 'terrace', label: 'Terrace', eye: new THREE.Vector3(0, 1.6, 7.35),
      lookAt: new THREE.Vector3(0, 1.3, 40), hotspot: new THREE.Vector3(0, 1.2, 8.25) },
  ];

  return {
    group,
    rooms,
    furniture,
    materials,
    setEvening(t: number): void {
      materials.glow.emissiveIntensity = 1.7 * THREE.MathUtils.clamp(t, 0, 1);
    },
    dispose(): void {
      for (const geometry of ownedGeometries) geometry.dispose();
      for (const material of Object.values(materials)) material.dispose();
      for (const material of extraMaterials) material.dispose();
      artworkTexture?.dispose();
      group.clear();
    },
  };
}
