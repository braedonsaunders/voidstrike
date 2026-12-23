import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { TreeCover } from '@/rendering/TreeCover';

/** A tree in the middle, seen from the south and from high above. */
function look(units: number[], seconds = 2): number {
  const cover = new TreeCover();
  const fades = new THREE.InstancedBufferAttribute(new Float32Array(1), 1);
  cover.add({ x: 50, y: 50, ground: 0, height: 9, radius: 4.5, fades, index: 0 });
  const camera = new THREE.Vector3(50, 40, 80);
  for (let time = 0; time < seconds; time += 1 / 60) cover.update(1 / 60, camera, units);
  return fades.getX(0);
}

describe('TreeCover', () => {
  it('leaves trees alone that hide nobody', () => {
    expect(look([])).toBe(0);
    expect(look([20, 50, 80, 50])).toBe(0);
  });

  it('fades a tree in front of a unit', () => {
    expect(look([50, 46])).toBe(1);
    expect(look([51, 51])).toBe(1);
  });

  it('does not mind units in front of a tree or far behind it', () => {
    expect(look([50, 57])).toBe(0);
    expect(look([50, 34])).toBe(0);
  });

  it('fades gradually', () => {
    const early = look([50, 46], 0.1);
    expect(early).toBeGreaterThan(0.1);
    expect(early).toBeLessThan(0.7);
  });
});
