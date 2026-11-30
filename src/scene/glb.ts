import * as THREE from 'three';
import MODELS from 'virtual:models';

/* GLB props (e.g. generated with Meshy AI) replace procedural ones automatically.
   Drop a file with one of the names in MESHY_PROMPTS.md into public/models/ (run
   `npm run models` to compress it first). The list of present files is baked in at build time
   by the `models` Vite plugin, so nothing is requested unless the file exists.
   Convention for every model: Y up, metres not required (we rescale), FRONT facing +Z,
   origin anywhere (we re-centre on the bottom-centre of the bounding box). */

export interface Fit { height?: number; length?: number; box?: THREE.Vector3 }
export interface PropSpec {
  file: string;
  /** procedural object(s) to hide once the model is in */
  hide: (THREE.Object3D | undefined)[];
  /** world matrices (ground-contact centre, facing, uniform scale) */
  slots: THREE.Matrix4[];
  fit: Fit;
  /** extra yaw if a generated model faces the wrong way */
  rotateY?: number;
  shadows?: boolean;
  /** parent for the instances (defaults to scene). Slots are in this parent's space. */
  parent?: THREE.Object3D;
}

export const availableModels = new Set<string>(MODELS);

export async function loadProps(scene: THREE.Scene, specs: PropSpec[], onLoaded: () => void) {
  const todo = specs.filter((s) => availableModels.has(s.file) && s.slots.length);
  if (!todo.length) return 0;
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const cache = new Map<string, Promise<THREE.Group>>();
  const load = (file: string) => {
    let p = cache.get(file);
    if (!p) cache.set(file, (p = loader.loadAsync(import.meta.env.BASE_URL + 'models/' + file).then((g) => g.scene)));
    return p;
  };
  let done = 0;
  // one at a time keeps the main thread responsive while the visitor scrolls
  for (const spec of todo) {
    try {
      const root = await load(spec.file);
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      let s = 1;
      if (spec.fit.box) s = Math.min(spec.fit.box.x / size.x, spec.fit.box.y / size.y, spec.fit.box.z / size.z);
      else if (spec.fit.length) s = spec.fit.length / Math.max(size.x, size.z);
      else if (spec.fit.height) s = spec.fit.height / size.y;
      const norm = new THREE.Matrix4()
        .makeRotationY(spec.rotateY ?? 0)
        .multiply(new THREE.Matrix4().makeScale(s, s, s))
        .multiply(new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2));
      const group = new THREE.Group();
      group.name = spec.file;
      const m = new THREE.Matrix4();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((mm) => {
          const sm = mm as THREE.MeshStandardMaterial;
          if (sm.map) sm.map.anisotropy = 4;
          sm.envMapIntensity = 0.9;
        });
        const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, spec.slots.length);
        spec.slots.forEach((slot, i) => inst.setMatrixAt(i, m.copy(slot).multiply(norm).multiply(mesh.matrixWorld)));
        inst.castShadow = spec.shadows ?? true;
        inst.receiveShadow = true;
        inst.computeBoundingSphere();
        group.add(inst);
      });
      spec.hide.forEach((h) => h && (h.visible = false));
      (spec.parent ?? scene).add(group);
      done++;
      onLoaded();
    } catch (err) {
      console.warn('[models] keeping procedural', spec.file, err);
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  return done;
}
