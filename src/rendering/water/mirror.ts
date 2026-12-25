import * as THREE from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  float,
  perspectiveDepthToViewZ,
  positionView,
  reflect,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec4,
} from 'three/tsl';

/** How often a ray looks whether it has hit something, and how far it goes, in meters. */
const LOOKS = 18;
const FIRST_LOOK = 0.35;
const GROWTH = 1.27;

const nothing = new THREE.DepthTexture(1, 1);
const depth = texture(nothing);
const picture = texture(new THREE.Texture());
const uIsThere = uniform(0);

/** What is solid in the picture, and all of the one before. Null if nobody has them. */
export function setMirrorSource(
  source: { depth: THREE.Texture; picture: THREE.Texture } | null
): void {
  uIsThere.value = source ? 1 : 0;
  depth.value = source?.depth ?? nothing;
  if (source) picture.value = source.picture;
}

/** What the water reflects of the things on the screen: the color, and how sure that is, 0-1. */
export const getMirrored = (normal: THREE.Node<'vec3'>): THREE.Node<'vec4'> =>
  Fn(() => {
    const result = vec4(0).toVar();
    If(uIsThere.greaterThan(0.5), () => {
      const ray = reflect(positionView.normalize(), normal).toVar();
      const away = float(FIRST_LOOK).toVar();
      const step = float(FIRST_LOOK).toVar();
      Loop(LOOKS, () => {
        const at = positionView.add(ray.mul(away)).toVar();
        const clip = cameraProjectionMatrix.mul(vec4(at, 1)).toVar();
        const uv = vec2(clip.x, clip.y.negate()).div(clip.w).mul(0.5).add(0.5).toVar();
        const isOutside = uv.x.min(uv.y).lessThan(0).or(uv.x.max(uv.y).greaterThan(1));
        If(isOutside.or(at.z.greaterThan(-0.2)), () => {
          Break();
        });
        const surface = perspectiveDepthToViewZ(depth.sample(uv).r, cameraNear, cameraFar);
        const behind = surface.sub(at.z).toVar();
        If(behind.greaterThan(0).and(behind.lessThan(step.mul(1.6).add(0.5))), () => {
          const edge = uv.sub(0.5).abs();
          const sure = smoothstep(0.5, 0.4, edge.x.max(edge.y));
          result.assign(vec4(picture.sample(uv).rgb.min(6), sure));
          Break();
        });
        step.mulAssign(GROWTH);
        away.addAssign(step);
      });
    });
    return result;
  }, 'vec4')();
