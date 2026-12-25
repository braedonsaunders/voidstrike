import * as THREE from 'three/webgpu';

const SIZE = 256;
/** Bubbles along each side, from large to small, and how much each size counts. */
const BUBBLES = [
  [9, 0.5],
  [19, 0.32],
  [41, 0.18],
] as const;

/**
 * Threads of foam between bubbles, seamless. Brighter where there is still some when most
 * of it is gone already.
 */
export function createFoamTexture(): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const total = new Float32Array(SIZE * SIZE);
  let state = 7919;
  const random = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
  for (const [cells, weight] of BUBBLES) {
    const points = Float32Array.from({ length: cells * cells * 2 }, random);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const [u, v] = [(x / SIZE) * cells, (y / SIZE) * cells];
        const [left, top] = [Math.floor(u), Math.floor(v)];
        let [closest, second] = [9, 9];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const cell = ((top + dy + cells) % cells) * cells + ((left + dx + cells) % cells);
            const away = Math.hypot(
              left + dx + points[cell * 2] - u,
              top + dy + points[cell * 2 + 1] - v
            );
            if (away < closest) [closest, second] = [away, closest];
            else if (away < second) second = away;
          }
        }
        // Walls between two bubbles are where both are as far away
        total[y * SIZE + x] += weight * Math.max(0, 1 - (second - closest) * 2.1);
      }
    }
  }
  const sorted = total.slice().sort();
  for (let i = 0; i < total.length; i++) {
    // As many bright as dark ones, so that an amount of foam covers that share of the water
    let [low, high] = [0, sorted.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle] < total[i]) low = middle + 1;
      else high = middle;
    }
    data.fill((low / sorted.length) * 255, i * 4, i * 4 + 4);
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
