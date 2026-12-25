/**
 * FogOfWarPass - Darkens what the player cannot see.
 *
 * Runs on the finished image: the depth buffer says where on the map each pixel
 * lies, and the vision texture says whether the player can see that place.
 */

import * as THREE from 'three/webgpu';
import {
  Fn,
  clamp,
  dot,
  float,
  getViewPosition,
  max,
  mix,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

/** How far edges are softened, in vision cells. */
const EDGE_BLUR = 2.5;
/** Explored ground loses most of its color and half of its light. */
const EXPLORED_DESATURATION = 0.7;
const EXPLORED_LIGHT = [0.425, 0.45, 0.5] as const;
const UNEXPLORED_LIGHT = [0.013, 0.0137, 0.0144] as const;
/** A hint of the terrain shows through, but nothing that would help the player. */
const UNEXPLORED_OPACITY = 0.985;
/** The same for somebody on the ground. */
const EXPLORED_DESATURATION_GROUND = 0.4;
const EXPLORED_LIGHT_GROUND = 0.72;
const MIST_LIGHT = 0.42;
const MIST_OPACITY = 0.93;
/** Nothing on a map is this high. The sky is. */
const SKY_HEIGHT = 45;
const RIM_COLOR = [0.072, 0.096, 0.12] as const;
/** High ground is a little clearer, which keeps cliffs readable. */
const HEIGHT_INFLUENCE = 0.25;
const MAX_HEIGHT = 20;

/** A 3x3 Gaussian. */
const BLUR_KERNEL = [-1, 0, 1].flatMap((x) =>
  [-1, 0, 1].map((y) => ({ x, y, weight: (x === 0 ? 0.5 : 0.25) * (y === 0 ? 0.5 : 0.25) }))
);

export interface FogOfWarPass {
  node: THREE.Node<'vec4'>;
  /** Red is explored, alpha is visible. Null shows everything, as for spectators. */
  setVisionTexture: (vision: THREE.Texture | null) => void;
  updateCamera: (camera: THREE.PerspectiveCamera) => void;
  /** For those who look along the ground, 0-1: what they do not know lies in mist, below a sky. */
  setGroundView: (amount: number, mist: THREE.Color) => void;
  dispose: () => void;
}

export function createFogOfWarPass(
  sceneColor: THREE.TextureNode,
  depth: THREE.TextureNode,
  map: { width: number; height: number }
): FogOfWarPass {
  const uHasVision = uniform(0);
  const uGround = uniform(0);
  const uMist = uniform(new THREE.Vector3());
  const uMapSize = uniform(new THREE.Vector2(map.width, map.height));
  const uGridSize = uniform(new THREE.Vector2(128, 128));
  // The camera's own matrices are jittered for anti-aliasing, which would make edges shimmer
  const uInverseProjection = uniform(new THREE.Matrix4());
  const uCameraWorld = uniform(new THREE.Matrix4());

  // The sampler is created from this texture and kept when the real one is swapped in
  const placeholder = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  placeholder.minFilter = THREE.LinearFilter;
  placeholder.magFilter = THREE.LinearFilter;
  placeholder.needsUpdate = true;
  const visionNode = texture(placeholder);

  // The type is given, because working it out through every earlier effect takes
  // the shader compiler seconds
  const node = Fn(() => {
    const screen = uv();
    const color = vec3(sceneColor.rgb).toVar();

    const view = getViewPosition(screen, depth.sample(screen).r, uInverseProjection);
    const world = uCameraWorld.mul(vec4(view, 1)).toVar();

    const position = world.xz.div(uMapSize).toVar();
    const texel = vec2(EDGE_BLUR).div(uGridSize).toVar();
    const seen = vec2(0).toVar();
    for (const { x, y, weight } of BLUR_KERNEL) {
      const sample = visionNode.sample(clamp(position.add(vec2(x, y).mul(texel)), 0.001, 0.999));
      seen.addAssign(sample.ra.mul(weight));
    }

    // Wide transitions: hard edges turn into jagged teeth where they cross slopes
    const explored = smoothstep(0.15, 0.85, seen.x).toVar();
    const visible = smoothstep(0.15, 0.85, seen.y).toVar();
    // Beyond the map is scenery that hides nothing
    const isBeyond = step(1, max(position.x.sub(0.5).abs(), position.y.sub(0.5).abs()).mul(2));
    const isSky = smoothstep(SKY_HEIGHT * 0.6, SKY_HEIGHT, world.y);
    visible.assign(max(visible, max(isBeyond, isSky).mul(uGround)));
    const unexplored = float(1).sub(max(visible, explored));

    const gray = vec3(dot(color, vec3(0.299, 0.587, 0.114)));
    const dimmed = mix(
      mix(color, gray, EXPLORED_DESATURATION).mul(vec3(...EXPLORED_LIGHT)),
      mix(color, gray, EXPLORED_DESATURATION_GROUND).mul(EXPLORED_LIGHT_GROUND),
      uGround
    );
    const density = float(1).sub(clamp(world.y.div(MAX_HEIGHT), 0, 1).mul(HEIGHT_INFLUENCE));
    const fogged = mix(color, dimmed, explored.mul(float(1).sub(visible)).mul(density)).toVar();
    const nothing = mix(vec3(...UNEXPLORED_LIGHT), uMist.mul(MIST_LIGHT), uGround);
    const opacity = mix(float(UNEXPLORED_OPACITY), float(MIST_OPACITY), uGround);
    fogged.assign(mix(fogged, nothing, unexplored.mul(opacity)));

    // A faint glow where sight ends
    const edge = visible.mul(float(1).sub(visible)).mul(4);
    fogged.addAssign(
      vec3(...RIM_COLOR)
        .mul(edge)
        .mul(visible)
        .mul(uGround.oneMinus())
    );

    return vec4(mix(color, fogged, uHasVision), 1);
  }, 'vec4')();

  return {
    node,
    setVisionTexture: (vision) => {
      visionNode.value = vision ?? placeholder;
      uHasVision.value = vision ? 1 : 0;
      const grid = vision?.image as { width: number; height: number } | undefined;
      if (grid) uGridSize.value.set(grid.width, grid.height);
    },
    setGroundView: (amount, mist) => {
      uGround.value = amount;
      uMist.value.set(mist.r, mist.g, mist.b);
    },
    updateCamera: (camera) => {
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      uInverseProjection.value.copy(camera.projectionMatrixInverse);
      uCameraWorld.value.copy(camera.matrixWorld);
    },
    dispose: () => placeholder.dispose(),
  };
}
