/* After the render: what a path tracer gives for free and a real-time render lacks.
   - ambient occlusion (GTAO): the soft contact shadow under trees, eaves, furniture and in every corner
   - AgX tone mapping (OutputPass), as Blender's view transform
   - the renders use AgX's "Punchy" look: a little more saturation and contrast than plain AgX
   The beauty pass renders into a 4x multisampled buffer, so edges stay clean. */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const Punchy = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, uSat: { value: 1.17 }, uCon: { value: 1.07 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uSat, uCon; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, uSat);
      c.rgb = (c.rgb - 0.5) * uCon + 0.5;
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), c.a);
    }`,
};

export interface Post { render(): void; setSize(w: number, h: number, dpr: number): void; ao: boolean; dropAO(): void }

export function makePost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, withAO: boolean): Post {
  const dpr = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(innerWidth * dpr, innerHeight * dpr, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  let gtao: GTAOPass | null = null;
  if (withAO) {
    gtao = new GTAOPass(scene, camera, innerWidth * dpr, innerHeight * dpr);
    // metres: contact shadows of trees, furniture, balconies; the denoiser keeps them soft
    gtao.updateGtaoMaterial({ radius: 1.8, distanceExponent: 1.6, thickness: 2.5, scale: 1.1, samples: 12 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    gtao.blendIntensity = 0.85;
    composer.addPass(gtao);
  }
  composer.addPass(new OutputPass());
  composer.addPass(new ShaderPass(Punchy));
  const post: Post = {
    ao: withAO,
    render: () => composer.render(),
    setSize(w, h, d) { composer.setPixelRatio(d); composer.setSize(w, h); },
    dropAO() { if (gtao) { gtao.enabled = false; post.ao = false; } },
  };
  return post;
}
