import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { SceneLights } from '@/rendering/SceneLights';

it('keeps going when there are fewer lights in the middle of a battle', () => {
  const scene = new THREE.Scene();
  const lights = new SceneLights(scene, 6);
  const at = new THREE.Vector3();
  for (let i = 0; i < 6; i++) lights.flash(at, 0xffaa00, 10 + i, 8, 1);
  lights.update(0.1, at);
  lights.setMaxLights(2);
  expect(() => lights.update(0.1, at)).not.toThrow();
  // The latest flashes are the ones that stay
  const burning = scene.children.map((light) => (light as THREE.PointLight).intensity);
  expect(burning).toHaveLength(2);
  expect(Math.min(...burning)).toBeGreaterThan(8);
});
