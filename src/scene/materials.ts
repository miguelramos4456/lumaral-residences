import * as THREE from 'three';
import { TextureBank, triplanar } from './textures';
import type { TexName, TriOpts } from './textures';

export type MatKey =
  | 'render' | 'stone' | 'path' | 'deck' | 'terra' | 'wood' | 'lawn' | 'leaf'
  | 'asphalt' | 'roof' | 'white' | 'canvas' | 'dark' | 'metal' | 'solar'
  | 'tile' | 'line' | 'lamp' | 'glassRail' | 'glassClear';

type TexturedRecipe = {
  color: string;
  roughness: number;
  texture: TexName;
  options: TriOpts;
  side?: THREE.Side;
};

const textured: Partial<Record<MatKey, TexturedRecipe>> = {
  render: { color: '#f2ece2', roughness: 0.88, texture: 'stucco', options: { mode: 'color', scale: 1 / 2.4, normal: 0.5, macro: 0.6, grime: 0.35, roughVar: 0.4 } },
  stone: { color: '#e2d4bc', roughness: 0.62, texture: 'paving', options: { mode: 'color', scale: 1 / 1.4, normal: 0.6, macro: 0.5, grime: 0.2, roughVar: 0.5 } },
  path: { color: '#efe7d8', roughness: 0.78, texture: 'paving', options: { mode: 'detail', strength: 0.6, scale: 1 / 2.2, normal: 0.6, macro: 0.7, roughVar: 0.5 } },
  deck: { color: '#b98a5e', roughness: 0.6, texture: 'deck', options: { mode: 'detail', strength: 0.9, scale: 1 / 2, normal: 0.8, roughVar: 0.6 } },
  terra: { color: '#bd6640', roughness: 0.7, texture: 'clay', options: { mode: 'detail', strength: 0.7, scale: 1 / 1.4, normal: 0.5, macro: 0.4 } },
  wood: { color: '#a5784f', roughness: 0.62, texture: 'oak', options: { mode: 'detail', strength: 0.9, scale: 1 / 1.2 } },
  lawn: { color: '#7e9a4f', roughness: 0.95, texture: 'grass', options: { mode: 'detail', strength: 0.95, scale: 1 / 2.2, normal: 0.9, macro: 0.8 } },
  leaf: { color: '#55693a', roughness: 0.9, texture: 'grass', options: { mode: 'detail', strength: 0.9, scale: 1 / 0.8, normal: 1, macro: 0.5 } },
  asphalt: { color: '#7f7b76', roughness: 0.92, texture: 'asphalt', options: { mode: 'detail', strength: 0.8, scale: 1 / 9, macro: 0.6 } },
  roof: { color: '#cdc4b6', roughness: 0.95, texture: 'paving', options: { mode: 'detail', strength: 0.7, scale: 1 / 1.5 } },
  white: { color: '#f6f3ed', roughness: 0.45, texture: 'stucco', options: { mode: 'detail', strength: 0.15, scale: 1 / 1.2 } },
  canvas: { color: '#ece0c9', roughness: 0.9, texture: 'linen', side: THREE.DoubleSide, options: { mode: 'detail', strength: 0.7, scale: 1 / 0.9, normal: 0.6 } },
  tile: { color: '#79c3c8', roughness: 0.2, texture: 'paving', options: { mode: 'detail', strength: 0.35, scale: 1 / 0.6 } },
};

/** Build a separate material for each mesh so baked AO can be attached per object. */
export function makeMaterial(key: MatKey | string, bank: TextureBank, tier: 'low' | 'mid' | 'high'): THREE.MeshStandardMaterial {
  const recipe = textured[key as MatKey];
  if (recipe) {
    const material = new THREE.MeshStandardMaterial({ color: recipe.color, roughness: recipe.roughness, side: recipe.side ?? THREE.FrontSide });
    const options = tier === 'low'
      ? { ...recipe.options, normal: 0, macro: 0, grime: 0 }
      : recipe.options;
    return triplanar(material, bank.get(recipe.texture), options);
  }

  switch (key) {
    case 'dark': return new THREE.MeshStandardMaterial({ color: '#3a332c', metalness: 0.55, roughness: 0.38 });
    case 'metal': return new THREE.MeshStandardMaterial({ color: '#c8ccd0', metalness: 0.95, roughness: 0.22 });
    case 'solar': return new THREE.MeshStandardMaterial({ color: '#18222c', metalness: 0.5, roughness: 0.18 });
    case 'line': return new THREE.MeshStandardMaterial({ color: '#f1f0ea', roughness: 0.7 });
    case 'lamp': {
      const material = new THREE.MeshStandardMaterial({ color: '#fff2d6', roughness: 0.4, emissive: '#ffbb6a', emissiveIntensity: 0 });
      material.userData.lamp = true;
      return material;
    }
    case 'glassRail': return new THREE.MeshStandardMaterial({ color: '#cfe6ea', metalness: 0.1, roughness: 0.04, transparent: true, opacity: 0.22, depthWrite: false });
    case 'glassClear': return new THREE.MeshStandardMaterial({ color: '#bcd8de', metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.3, depthWrite: false });
    default: return new THREE.MeshStandardMaterial({ color: '#cccccc', roughness: 0.8 });
  }
}
