import * as THREE from 'three';

export interface Backdrop {
  group: THREE.Group;
  /** t: 0 midday .. 1 sunset; haze: fog/horizon colour; sunDir: normalized world sun direction */
  setLighting(t: number, haze: THREE.Color, sunDir: THREE.Vector3): void;
  dispose(): void;
}

// Integer hashing keeps the landscape and settlements stable between builds.
function hash(n: number): number {
  let h = Math.imul(n ^ 0x6d2b79f5, 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  return THREE.MathUtils.lerp(hash(i + seed), hash(i + seed + 1), s);
}

/** Seven draw calls; 10,560 landscape triangles (3,456 on lowEnd), plus haze. */
export function buildBackdrop(lowEnd: boolean): Backdrop {
  const group = new THREE.Group();
  group.name = 'Mediterranean distant coast';
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const haze = { value: new THREE.Color('#b6c8cf') };
  const sunset = { value: 0 };
  const sun = { value: new THREE.Vector3(-0.4, 0.7, 0.5).normalize() };

  function landscapeMaterial(color: string, aerial: number): THREE.ShaderMaterial {
    const material = new THREE.ShaderMaterial({
      fog: false,
      depthWrite: true,
      side: THREE.DoubleSide,
      uniforms: {
        uHaze: haze, uSunset: sunset, uSun: sun,
        uColor: { value: new THREE.Color(color) }, uAerial: { value: aerial },
      },
      vertexShader: `
        attribute float elevation;
        varying vec3 vWorld;
        varying vec3 vNormal;
        varying float vElevation;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          vElevation = elevation;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform vec3 uHaze, uColor, uSun;
        uniform float uSunset, uAerial;
        varying vec3 vWorld, vNormal;
        varying float vElevation;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                     mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
        }
        void main() {
          vec3 n = normalize(vNormal);
          if (!gl_FrontFacing) n = -n;
          float facing = max(dot(n, normalize(uSun)), 0.0);
          float variation = noise(vWorld.xz * 0.003 + vWorld.y * 0.002);
          float height = clamp(vElevation, 0.0, 1.0);
          vec3 rock = uColor * (0.72 + 0.23 * height + 0.12 * variation + 0.10 * facing);
          rock *= mix(vec3(1), vec3(1.09, 0.89, 0.80), uSunset);
          float rim = smoothstep(0.65, 1.0, height) * pow(facing, 2.0);
          rock += vec3(0.22, 0.09, 0.025) * rim * uSunset;
          float baseHaze = (1.0 - smoothstep(0.0, 230.0, vWorld.y)) * 0.15;
          gl_FragColor = vec4(mix(rock, uHaze, clamp(uAerial + baseHaze, 0.0, 0.94)), 1);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    materials.push(material);
    return material;
  }

  // Indexed grids give the ribbons real folded flanks rather than vertical cards.
  function grid(
    columns: number, rows: number,
    sample: (u: number, v: number) => [number, number, number, number],
    material: THREE.Material, name: string,
  ): void {
    const positions: number[] = [];
    const elevations: number[] = [];
    const indices: number[] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const [x, y, z, elevation] = sample(i / columns, j / rows);
        positions.push(x, y, z);
        elevations.push(elevation);
        if (j < rows && i < columns) {
          const a = j * (columns + 1) + i;
          const b = a + columns + 1;
          indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('elevation', new THREE.Float32BufferAttribute(elevations, 1));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    group.add(mesh);
  }

  for (let layer = 0; layer < 3; layer++) {
    const seed = 193 + layer * 137;
    grid(lowEnd ? 144 : 320, lowEnd ? 3 : 4, (u, v) => {
      const x = (u - 0.5) * 14000;
      const shape = 0.56 * noise(x / 1050, seed)
        + 0.28 * noise(x / 420, seed + 53)
        + 0.12 * noise(x / (110 + layer * 60), seed + 109)
        + 0.04 * noise(x / 48, seed + 179);
      const peak = 250 + layer * 105 + shape * (230 + layer * 10);
      const crestZ = -2650 - layer * 1050 - 180 * noise(x / 850, seed + 31);
      const fold = Math.sin(v * Math.PI) * (noise(x / 210, seed + 71) - 0.5) * 180;
      return [x, -100 + (peak + 100) * v,
        crestZ + (1 - v) * 450 + fold, v];
    }, landscapeMaterial(['#647466', '#6e7c7b', '#78868d'][layer]!, 0.32 + layer * 0.23),
    `Inland ridge ${layer + 1}`);
  }

  // Radial, closed-at-the-shore landforms: below-water perimeter prevents gaps.
  function headland(left: boolean, angle: number, radius: number): [number, number, number, number] {
    const seed = left ? 811 : 1237;
    const edge = 1 + 0.09 * Math.sin(angle * 3) + 0.045 * Math.cos(angle * 7);
    const x = (left ? -2300 : 2680) + Math.cos(angle) * radius * (left ? 760 : 1060) * edge;
    const z = -350 + Math.sin(angle) * radius * 1250 * edge;
    const mound = Math.pow(Math.max(0, 1 - radius * radius), 1.4);
    const y = -24 + mound * (left ? 205 : 245) * (0.75 + 0.25 * noise(x / 240 + z / 530, seed));
    return [x, y, z, Math.max(0, y / 230)];
  }
  for (const left of [true, false]) {
    grid(lowEnd ? 36 : 72, lowEnd ? 6 : 10,
      (u, v) => headland(left, u * Math.PI * 2, v),
      landscapeMaterial('#79806a', 0.38), left ? 'Western headland' : 'Eastern headland');
  }

  const lightPositions: number[] = [];
  const lightColors: number[] = [];
  const count = lowEnd ? 600 : 1000;
  const lampColor = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const left = hash(i * 7 + 301) < 0.78;
    // Settlements follow the sea-facing slopes, with clumps separated by dark land.
    const cluster = Math.floor(hash(i * 11 + 53) * 5);
    const angle = 0.22 + cluster * 0.55 + (hash(i * 13 + 19) - 0.5) * 0.28;
    const radius = 0.54 + hash(i * 17 + 97) * 0.32;
    const [x, y, z] = headland(left, angle, radius);
    lightPositions.push(x, y + 5, z);
    lampColor.setRGB(1, 0.48 + hash(i + 81) * 0.27, 0.16 + hash(i + 173) * 0.18);
    lightColors.push(lampColor.r, lampColor.g, lampColor.b);
  }
  const lightsGeometry = new THREE.BufferGeometry();
  lightsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lightPositions, 3));
  lightsGeometry.setAttribute('color', new THREE.Float32BufferAttribute(lightColors, 3));
  geometries.push(lightsGeometry);
  const lightsMaterial = new THREE.PointsMaterial({
    color: 0xffffff, vertexColors: true, size: lowEnd ? 8 : 6,
    sizeAttenuation: true, transparent: true, opacity: 0,
    fog: false, depthWrite: true, alphaTest: 0.01,
  });
  materials.push(lightsMaterial);
  const lights = new THREE.Points(lightsGeometry, lightsMaterial);
  lights.name = 'Distant coastal town lights';
  lights.visible = false;
  group.add(lights);

  const hazeGeometry = new THREE.CylinderGeometry(5500, 5500, 600, lowEnd ? 96 : 160, 1, true);
  hazeGeometry.translate(0, 300, 0);
  geometries.push(hazeGeometry);
  const hazeMaterial = new THREE.ShaderMaterial({
    uniforms: { uHaze: haze }, fog: false, transparent: true,
    depthWrite: false, side: THREE.BackSide,
    vertexShader: `
      varying float vHeight;
      void main() {
        vHeight = position.y / 600.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1);
      }
    `,
    fragmentShader: `
      uniform vec3 uHaze;
      varying float vHeight;
      void main() {
        float alpha = pow(1.0 - smoothstep(0.0, 1.0, vHeight), 2.0);
        gl_FragColor = vec4(uHaze, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  materials.push(hazeMaterial);
  const band = new THREE.Mesh(hazeGeometry, hazeMaterial);
  band.name = 'Horizon haze';
  band.renderOrder = 1;
  group.add(band);

  return {
    group,
    setLighting(t, horizonColor, sunDir) {
      const amount = THREE.MathUtils.clamp(t, 0, 1);
      sunset.value = amount;
      haze.value.copy(horizonColor);
      sun.value.copy(sunDir).normalize();
      lightsMaterial.opacity = THREE.MathUtils.smoothstep(amount, 0.4, 1);
      lights.visible = lightsMaterial.opacity > 0.01;
    },
    dispose() {
      group.removeFromParent();
      group.clear();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
