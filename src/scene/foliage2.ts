import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Plant { geometry: THREE.BufferGeometry; material: THREE.Material; }
type ShrubKind = 'lavender' | 'rosemary' | 'green' | 'bougain';
type Species = 'palm' | 'olive' | 'cypress' | ShrubKind;
const textures = new Map<Species, THREE.CanvasTexture>();
const TAU = Math.PI * 2;
// Foliage occupies the bottom 90% of the atlas; the separated white swatch
// lets solid wood use the same map, shader and draw call as the cut-out leaves.
const LEAF_V = 0.9;
const v3 = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paint in normalized foliage coordinates, with the growth origin at (0.5, 1). */
function texture(species: Species): THREE.CanvasTexture {
  const cached = textures.get(species);
  if (cached) return cached;
  const size = typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4 ? 256 : 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Foliage requires a Canvas 2D context.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size * 0.035);
  ctx.translate(0, size * (1 - LEAF_V));
  ctx.scale(size, size * LEAF_V);
  const rng = random(137 + [...species].reduce((sum, char) => sum + char.charCodeAt(0) * 31, 0));
  const line = (x: number, y: number, ex: number, ey: number, width: number, color: string): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
  };
  const leaf = (x: number, y: number, length: number, width: number, angle: number, color: string): void => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, -length / 2);
    ctx.bezierCurveTo(width, -length * 0.2, width * 0.65, length * 0.35, 0, length / 2);
    ctx.bezierCurveTo(-width * 0.65, length * 0.35, -width, -length * 0.2, 0, -length / 2);
    ctx.fill(); ctx.restore();
  };
  if (species === 'palm') {
    // Radial, split palmate blades rather than a feather-palm silhouette.
    line(0.5, 0.99, 0.5, 0.61, 0.014, '#687642');
    for (let i = 0; i < 53; i++) {
      const a = -1.32 + i / 52 * 2.64;
      const length = 0.55 + rng() * 0.14;
      const ex = 0.5 + Math.sin(a) * length * 0.68;
      const ey = 0.66 - Math.cos(a) * length * 0.9;
      const shade = 27 + rng() * 18;
      ctx.fillStyle = `hsl(${77 + rng() * 23} 34% ${shade}%)`;
      ctx.beginPath(); ctx.moveTo(0.5, 0.68);
      ctx.quadraticCurveTo(0.5 + (ex - 0.5) * 0.6 - 0.012, (ey + 0.68) / 2, ex - 0.008, ey);
      ctx.lineTo(ex + 0.007, ey + 0.025);
      ctx.quadraticCurveTo(0.5 + (ex - 0.5) * 0.6 + 0.012, (ey + 0.68) / 2, 0.5, 0.68);
      ctx.fill();
      line(0.5, 0.68, ex, ey, 0.0018, `hsl(80 29% ${shade + 12}%)`);
    }
  } else {
    const needle = species === 'cypress' || species === 'rosemary';
    const count = species === 'cypress' ? 78 : species === 'olive' ? 25 : 38;
    for (let branch = 0; branch < count; branch++) {
      const angle = rng() * TAU;
      const radius = Math.sqrt(rng());
      const ex = 0.5 + Math.cos(angle) * radius * 0.42;
      const ey = 0.48 + Math.sin(angle) * radius * 0.41;
      const sx = 0.5 + (ex - 0.5) * 0.2;
      const sy = 0.92;
      line(sx, sy, ex, ey, needle ? 0.004 : 0.005, species === 'olive' ? '#686b4a' : '#455b30');
      const steps = needle ? 18 : 10;
      for (let j = 1; j <= steps; j++) {
        const t = j / steps;
        const x = THREE.MathUtils.lerp(sx, ex, t);
        const y = THREE.MathUtils.lerp(sy, ey, t);
        for (const side of [-1, 1]) {
          const a = Math.atan2(ey - sy, ex - sx) + Math.PI / 2 + side * 0.65;
          const length = needle ? 0.035 + rng() * 0.025 : 0.035 + rng() * 0.037;
          const hue = species === 'olive' ? 85 + rng() * 22 : 97 + rng() * 27;
          const light = species === 'olive' ? 37 + rng() * 27 : 21 + rng() * 24;
          leaf(x + side * 0.013, y, length, needle ? 0.005 : 0.012,
            a, `hsl(${hue} ${species === 'olive' ? 17 : 32}% ${light}%)`);
        }
      }
      if (species === 'lavender') {
        for (let j = 0; j < 9; j++) {
          leaf(ex + (rng() - 0.5) * 0.025, ey - j * 0.009, 0.022, 0.011,
            (rng() - 0.5) * 1.4, `hsl(${260 + rng() * 25} 41% ${43 + rng() * 24}%)`);
        }
      } else if (species === 'bougain' && branch % 2 === 0) {
        for (let j = 0; j < 3; j++) {
          leaf(ex + (rng() - 0.5) * 0.055, ey + (rng() - 0.5) * 0.045,
            0.075, 0.031, j * TAU / 3, `hsl(${315 + rng() * 20} 68% ${40 + rng() * 20}%)`);
        }
      }
    }
  }
  const result = new THREE.CanvasTexture(canvas);
  result.name = `foliage2-${species}`;
  result.format = THREE.RGBAFormat;
  result.colorSpace = THREE.SRGBColorSpace;
  result.generateMipmaps = true;
  result.minFilter = THREE.LinearMipmapLinearFilter;
  result.magFilter = THREE.LinearFilter;
  result.anisotropy = 4;
  textures.set(species, result);
  return result;
}

/** Curved strip: UVs keep the painted stem at the base and blades at the tip. */
function card(path: (t: number) => THREE.Vector3, across: THREE.Vector3,
  width: number, segments: number, shade: number, tint = new THREE.Color(1, 1, 1)): THREE.BufferGeometry {
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], winds: number[] = [], indices: number[] = [];
  for (let row = 0; row <= segments; row++) {
    const t = row / segments;
    const center = path(t);
    for (const side of [-1, 1]) {
      const p = center.clone().addScaledVector(across, side * width * 0.5);
      positions.push(p.x, p.y, p.z);
      uvs.push((side + 1) / 2, t * LEAF_V);
      const light = THREE.MathUtils.lerp(shade, 1, Math.pow(t, 0.7));
      colors.push(tint.r * light, tint.g * light, tint.b * light);
      winds.push(t);
    }
    if (row < segments) {
      const a = row * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('wind', new THREE.Float32BufferAttribute(winds, 1));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}

/** Indexed capped tube, with all wood UVs inside the mip-safe white atlas swatch. */
function wood(path: (t: number) => THREE.Vector3, bottom: number, top: number,
  radial: number, rings: number, ringed = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(top, bottom, 1, radial, rings, false);
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const colors: number[] = [];
  const dark = new THREE.Color(ringed ? '#73604b' : '#625a47');
  const light = new THREE.Color(ringed ? '#b6a084' : '#9a927a');
  const color = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5;
    const center = path(t);
    const tangent = path(Math.min(1, t + 0.001)).sub(path(Math.max(0, t - 0.001))).normalize();
    const rotation = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), tangent);
    const band = ringed ? Math.round(t * rings) % 2 : 0;
    const offset = v3(p.getX(i), 0, p.getZ(i)).multiplyScalar(1 + band * 0.055).applyQuaternion(rotation);
    p.setXYZ(i, center.x + offset.x, center.y + offset.y, center.z + offset.z);
    uv.setXY(i, 0.5, 0.983);
    color.copy(dark).lerp(light, ringed ? 0.18 + band * 0.6 : 0.25 + 0.25 * Math.sin(i * 2.4) + t * 0.2);
    colors.push(color.r, color.g, color.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('wind', new THREE.Float32BufferAttribute(new Float32Array(p.count), 1));
  g.computeVertexNormals();
  return g;
}

function finish(species: Species, parts: THREE.BufferGeometry[], budget: number): Plant {
  const geometry = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!geometry || !geometry.index) throw new Error(`Could not merge ${species} foliage.`);
  if (geometry.index.count / 3 > budget) throw new Error(`${species} exceeds triangle budget.`);
  geometry.name = `foliage2-${species}`;
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const map = texture(species);
  const material = new THREE.MeshStandardMaterial({
    map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.82,
    metalness: 0, vertexColors: true, transparent: false,
  });
  material.name = geometry.name;
  material.alphaToCoverage = false;
  // Avoid the second transparent back-face pass when used by InstancedMesh.
  material.forceSinglePass = true;
  const customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5, side: THREE.DoubleSide,
  });
  customDepthMaterial.alphaToCoverage = false;
  // customDepthMaterial is a MESH property in three.js, not a material property.
  // With the fixed Plant API, hand it off as metadata. At mesh construction:
  // mesh.customDepthMaterial = plant.material.userData.customDepthMaterial;
  // If adding wind in onBeforeCompile, apply the same deformation to this depth shader.
  material.userData.customDepthMaterial = customDepthMaterial;
  material.addEventListener('dispose', () => customDepthMaterial.dispose());
  // Textures are module-owned and shared; disposing a Plant must not dispose its map.
  return { geometry, material };
}

/** Washingtonia palm ~9.5 m, ringed curved trunk, dead skirt and 18 crossed fan fronds. */
export function makePalm(): Plant {
  const parts: THREE.BufferGeometry[] = [];
  const rng = random(123);
  const crown = v3(0.65, 8, 0.16);
  parts.push(wood(t => v3(0.65 * t * t, 8 * t, 0.16 * t * t), 0.29, 0.16, 8, 40, true));
  for (let i = 0; i < 18; i++) {
    const tier = Math.floor(i / 6);
    const angle = (i % 6) * TAU / 6 + tier * 0.41 + rng() * 0.13;
    const out = v3(Math.cos(angle), 0, Math.sin(angle));
    const across = v3(-out.z, 0, out.x);
    const reach = 2.5 + rng() * 0.45;
    const lift = [3.8, 2.0, 0.5][tier];
    const droop = [2.4, 2.5, 2.2][tier];
    const path = (t: number): THREE.Vector3 => crown.clone().addScaledVector(out, t * reach)
      .add(v3(0, lift * t - droop * t * t, 0));
    parts.push(card(path, across, 1.7, 7, 0.49));
    parts.push(card(path, v3(0, 1, 0), 0.85, 7, 0.58));
  }
  for (let i = 0; i < 10; i++) {
    const angle = i * TAU / 10;
    const out = v3(Math.cos(angle), 0, Math.sin(angle));
    const path = (t: number): THREE.Vector3 => crown.clone().addScaledVector(out, 0.15 + 0.5 * Math.sin(t * 2))
      .add(v3(0, -0.15 - t * 1.55, 0));
    parts.push(card(path, v3(-out.z, 0, out.x), 0.65, 4, 0.5, new THREE.Color('#a78a50')));
  }
  return finish('palm', parts, 1400);
}

/** Olive ~4.5 m, twisted forked wood and ten airy, silver-green leaf clusters. */
export function makeOlive(): Plant {
  const rng = random(937);
  const parts: THREE.BufferGeometry[] = [];
  parts.push(wood(t => v3(Math.sin(t * 5) * 0.13, t * 2.5, Math.sin(t * 3) * 0.13), 0.22, 0.08, 7, 10));
  for (let branch = 0; branch < 4; branch++) {
    const angle = branch * TAU / 4 + 0.2;
    parts.push(wood(t => v3(Math.cos(angle) * t * 1.1 + Math.sin(t * 4) * 0.12,
      1.4 + t * 1.95, Math.sin(angle) * t * 1.1), 0.10, 0.025, 6, 6));
  }
  for (let i = 0; i < 10; i++) {
    const angle = i * 2.39996;
    const radius = i < 7 ? 1.15 : 0.45;
    const base = v3(Math.cos(angle) * radius, i < 7 ? 2.25 + rng() * 0.45 : 3.05, Math.sin(angle) * radius);
    for (let cross = 0; cross < 2; cross++) {
      const a = angle + cross * Math.PI / 2;
      parts.push(card(t => base.clone().add(v3(Math.cos(angle) * t * 0.3, t * 1.4, Math.sin(angle) * t * 0.3)),
        v3(Math.cos(a), 0, Math.sin(a)), 1.6, 3, 0.52));
    }
  }
  return finish('olive', parts, 900);
}

/** Italian cypress ~9 m, twelve overlapping crossed tiers forming a tapered flame. */
export function makeCypress(): Plant {
  const parts = [wood(t => v3(0, t * 7.8, 0), 0.17, 0.035, 6, 5)];
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const y = 0.25 + t * 7.25;
    const width = 0.12 + 1.45 * Math.pow(1 - t, 0.65) * Math.min(1, 0.78 + t * 2);
    for (let cross = 0; cross < 2; cross++) {
      const a = i * 0.71 + cross * Math.PI / 2;
      parts.push(card(s => v3(0.06 * Math.sin(t * 4) + s * 0.035, y + s * 1.5, 0),
        v3(Math.cos(a), 0, Math.sin(a)), width, 3, 0.43 + t * 0.2));
    }
  }
  return finish('cypress', parts, 500);
}

/** Low ~1 m shrubs: eight pairs of crossed cards with species-specific painted leaves. */
export function makeShrub(kind: ShrubKind): Plant {
  const parts: THREE.BufferGeometry[] = [];
  const rng = random(181);
  for (let i = 0; i < 8; i++) {
    const angle = i * 2.39996;
    const radius = Math.sqrt(i / 8) * 0.3;
    const height = 0.85 + rng() * 0.15;
    for (let cross = 0; cross < 2; cross++) {
      const a = angle + cross * Math.PI / 2;
      parts.push(card(t => v3(Math.cos(angle) * (radius + 0.1 * t), height * t,
        Math.sin(angle) * (radius + 0.1 * t)), v3(Math.cos(a), 0, Math.sin(a)),
      kind === 'green' ? 0.95 : 0.75, 3, 0.48));
    }
  }
  return finish(kind, parts, 250);
}
