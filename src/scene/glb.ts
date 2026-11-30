import * as THREE from 'three';

/* Optional: swap procedural props for GLB models (e.g. generated with Meshy AI).
   Drop files in public/models/ and list them in public/models/manifest.json:
     { "palms": { "file": "palm.glb", "height": 9 } }
   Each key matches a set of instance slots passed in from the scene and the name of the
   procedural object it replaces. GLTFLoader is only downloaded if the manifest lists something. */

interface Entry { file: string; height: number; rotateY?: number }

export async function loadGlbSlots(scene: THREE.Scene, slots: Record<string, THREE.Matrix4[]>): Promise<boolean> {
  let manifest: Record<string, Entry> = {};
  try {
    const res = await fetch(import.meta.env.BASE_URL + 'models/manifest.json', { cache: 'force-cache' });
    if (!res.ok) return false;
    manifest = await res.json();
  } catch {
    return false;
  }
  const keys = Object.keys(manifest).filter((k) => slots[k]?.length);
  if (!keys.length) return false;
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  let changed = false;
  for (const key of keys) {
    const e = manifest[key];
    try {
      const gltf = await loader.loadAsync(import.meta.env.BASE_URL + 'models/' + e.file);
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const s = e.height / (size.y || 1);
      // normalise: base on the ground, centred, scaled to the requested height
      const norm = new THREE.Matrix4()
        .makeRotationY(e.rotateY ?? 0)
        .multiply(new THREE.Matrix4().makeScale(s, s, s))
        .multiply(new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2));
      const group = new THREE.Group();
      group.name = key + '-glb';
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, slots[key].length);
        const m = new THREE.Matrix4();
        slots[key].forEach((slot, i) => inst.setMatrixAt(i, m.copy(slot).multiply(norm).multiply(mesh.matrixWorld)));
        inst.castShadow = true;
        inst.receiveShadow = true;
        group.add(inst);
      });
      const old = scene.getObjectByName(key);
      if (old) old.visible = false;
      scene.add(group);
      changed = true;
    } catch (err) {
      console.warn('GLB slot failed, keeping procedural', key, err);
    }
  }
  return changed;
}
