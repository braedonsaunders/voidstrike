import * as THREE from 'three/webgpu';

const SIZE = 256;
const OCTAVES = [8, 16, 32, 64];

let shared: THREE.DataTexture | null = null;

function randomLattice(size: number, seed: number): Float32Array {
  let state = seed;
  return Float32Array.from({ length: size * size }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0xffffffff;
  });
}

/** Cloudy noise that repeats seamlessly, with a different pattern in each channel. */
function createNoise(): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let channel = 0; channel < 4; channel++) {
    const lattices = OCTAVES.map((cells) => randomLattice(cells, cells * 31 + channel * 977 + 1));
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        let total = 0;
        let weight = 0;
        OCTAVES.forEach((cells, octave) => {
          const lattice = lattices[octave];
          const u = (x / SIZE) * cells;
          const v = (y / SIZE) * cells;
          const left = Math.floor(u);
          const top = Math.floor(v);
          const fx = THREE.MathUtils.smoothstep(u - left, 0, 1);
          const fy = THREE.MathUtils.smoothstep(v - top, 0, 1);
          const at = (cx: number, cy: number): number =>
            lattice[(cy % cells) * cells + (cx % cells)];
          const upper = THREE.MathUtils.lerp(at(left, top), at(left + 1, top), fx);
          const lower = THREE.MathUtils.lerp(at(left, top + 1), at(left + 1, top + 1), fx);
          const strength = 1 / (octave + 1);
          total += THREE.MathUtils.lerp(upper, lower, fy) * strength;
          weight += strength;
        });
        // Averages crowd around the middle, so spread them out again
        const spread = THREE.MathUtils.clamp((total / weight - 0.5) * 1.8 + 0.5, 0, 1);
        data[(y * SIZE + x) * 4 + channel] = spread * 255;
      }
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function getNoiseTexture(): THREE.DataTexture {
  shared ??= createNoise();
  return shared;
}
