import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  dot,
  float,
  max,
  mix,
  mx_fractal_noise_float,
  mx_worley_noise_float,
  pow,
  smoothstep,
  vec2,
  vec3,
} from 'three/tsl';
import type { PlanetLook, SkyLook } from './skyLooks';

type Vec3Node = THREE.Node<'vec3'>;
type FloatNode = THREE.Node<'float'>;

const toLight = (hex: number): Vec3Node => {
  const { r, g, b } = new THREE.Color(hex);
  return vec3(r, g, b);
};

const towards = (at: readonly [number, number, number]): THREE.Vector3 =>
  new THREE.Vector3(...at).normalize();

const toNode = ({ x, y, z }: THREE.Vector3): Vec3Node => vec3(x, y, z);

/** A globe that the sun lights from the side, with bands, and a ring if it has one. */
function addPlanet(
  sky: Vec3Node,
  direction: Vec3Node,
  sun: THREE.Vector3,
  look: PlanetLook,
  seed: number
): Vec3Node {
  const center = towards(look.at);
  const right = new THREE.Vector3(0, 1, 0).cross(center).normalize();
  const up = center.clone().cross(right).normalize();
  const at = vec2(dot(direction, toNode(right)), dot(direction, toNode(up))).toVar();
  const isAhead = smoothstep(0, 0.1, dot(direction, toNode(center)));
  const { size } = look;
  const away = at.length().div(size).toVar();
  const bulge = float(1).sub(away.mul(away)).max(0).sqrt();
  const surface = vec3(at.div(size), bulge.negate()).toVar();
  const light = vec3(sun.dot(right), sun.dot(up), sun.dot(center));
  const lit = smoothstep(-0.15, 0.85, dot(surface, light)).toVar();
  const bands = mx_fractal_noise_float(
    vec3(at.x.div(size).mul(1.2), at.y.div(size).mul(5).add(at.x.div(size)), seed),
    4
  );
  const spots = mx_fractal_noise_float(vec3(surface.xy.mul(3.1), seed + 7), 4);
  const tone = bands.mul(0.45).add(spots.mul(0.35)).add(0.5).saturate();
  const globe = mix(toLight(look.dark), toLight(look.bright), tone.mul(lit).add(lit.mul(0.35)));
  const disc = smoothstep(1, 0.985, away).mul(isAhead);
  // Its night side has the color of the sky, like the moon by day
  const visible = disc.mul(mix(float(0.12), float(1), lit)).mul(look.strength);
  let result = mix(sky, globe, visible);
  const rim = smoothstep(1.12, 1, away)
    .mul(smoothstep(0.97, 1, away))
    .mul(isAhead);
  result = result.add(
    toLight(look.bright)
      .mul(rim)
      .mul(lit.add(0.1))
      .mul(look.strength * 0.35)
  );
  if (look.ring === undefined) return result;

  const tilted = vec2(at.x.mul(0.94).add(at.y.mul(0.34)), at.y.mul(0.94).sub(at.x.mul(0.34)));
  const ring = vec2(tilted.x, tilted.y.mul(4.6)).length().div(size).toVar();
  const grooves = mx_fractal_noise_float(vec2(ring.mul(15), seed), 3)
    .mul(0.45)
    .add(0.62);
  const isInFront = mix(
    smoothstep(0.99, 1.01, away),
    float(1),
    smoothstep(0.002, -0.002, tilted.y)
  );
  const share = smoothstep(1.3, 1.36, ring)
    .mul(smoothstep(2.25, 2.15, ring))
    .mul(grooves.saturate())
    .mul(isInFront)
    .mul(isAhead);
  return mix(result, toLight(look.ring), share.mul(look.strength * 0.8));
}

/** Ridges on the horizon, from far away to not quite as far. */
function addMountains(sky: Vec3Node, direction: Vec3Node, look: SkyLook): Vec3Node {
  const { mountains } = look;
  if (mountains.height === 0) return sky;
  const { x, y, z } = direction;
  // Around a circle, so that it closes behind you
  const around = vec2(x, z).normalize();
  const haze = toLight(look.haze);
  let result = sky;
  const layers = [
    { color: mountains.far, scale: 2.6, high: 0.115, haze: 0.62, seed: 3 },
    { color: mountains.near, scale: 3.9, high: 0.07, haze: 0.36, seed: 11 },
  ];
  for (const { color, scale, high, haze: share, seed } of layers) {
    const shape = vec3(around.mul(scale), seed);
    const ridged = mx_fractal_noise_float(shape, 6).abs().oneMinus();
    const massif = mx_fractal_noise_float(vec3(around.mul(scale * 0.35), seed + 5), 2)
      .mul(0.6)
      .add(0.62);
    const top = ridged
      .mul(ridged)
      .mul(massif)
      .mul(high * mountains.height)
      .toVar();
    const rock = mx_fractal_noise_float(vec3(around.mul(38), y.mul(60).add(seed)), 4);
    const face = toLight(color).mul(rock.mul(0.5).add(1));
    const snowline = smoothstep(0.45, 0.72, y.div(top.max(0.001)).add(rock.mul(0.35)));
    const covered = mix(face, vec3(0.86, 0.91, 0.98), snowline.mul(mountains.snow));
    const hazy = mix(
      covered,
      haze,
      smoothstep(top, 0, y)
        .mul(0.55)
        .add(share * 0.6)
    );
    result = mix(result, hazy, smoothstep(0.0022, -0.0008, y.sub(top)));
  }
  return result;
}

/** Everything there is above a world, as the light that comes from a direction. */
export function paintSky(look: SkyLook, from: Vec3Node): Vec3Node {
  const sunAt = towards(look.sun.at);
  return Fn(() => {
    const direction = from.toVar();
    const height = direction.y.max(0).toVar();
    const towardsSun = max(dot(direction, toNode(sunAt)), 0).toVar();
    const sunColor = toLight(look.sun.color);

    const sky: Vec3Node = mix(
      toLight(look.horizon),
      toLight(look.zenith),
      pow(height, float(0.52)).mul(1.12).min(1)
    ).toVar();
    // The air around the sun is brighter, most of all where it is thick
    sky.addAssign(sunColor.mul(pow(towardsSun, float(5)).mul(0.16 * look.sun.glow)));
    sky.addAssign(sunColor.mul(pow(towardsSun, float(48)).mul(0.5 * look.sun.glow)));

    if (look.stars > 0) {
      const field = mx_worley_noise_float(direction.mul(70)).toVar();
      const sparse = mx_worley_noise_float(direction.mul(23).add(4));
      const stars = smoothstep(0.075, 0, field).add(smoothstep(0.05, 0, sparse).mul(2.5));
      sky.addAssign(
        vec3(0.92, 0.96, 1.1)
          .mul(stars)
          .mul(smoothstep(0.05, 0.4, height))
          .mul(look.stars)
      );
    }

    if (look.veil) {
      const { color, second, strength, isNebula } = look.veil;
      if (isNebula) {
        const warp = mx_fractal_noise_float(direction.mul(1.7), 4);
        const cloud = mx_fractal_noise_float(direction.mul(2.3).add(warp.mul(0.9)), 6);
        const band = smoothstep(
          0.9,
          0,
          abs(dot(direction, vec3(0.45, 0.35, -0.82)).add(warp.mul(0.25)))
        );
        const glow = smoothstep(-0.1, 0.75, cloud).mul(band).toVar();
        const tone = mix(toLight(second), toLight(color), smoothstep(-0.3, 0.5, warp));
        sky.addAssign(
          tone
            .mul(glow)
            .mul(glow)
            .mul(strength * 1.6)
        );
        sky.addAssign(
          vec3(1, 0.75, 0.95)
            .mul(pow(glow, float(6)))
            .mul(strength * 1.4)
        );
      } else {
        // Curtains hang along winding lines, and fade towards the top
        const at = direction.xz.div(height.add(0.22)).toVar();
        const sway = mx_fractal_noise_float(at.mul(0.7), 3);
        const line = at.x.mul(0.8).add(at.y.mul(0.45)).add(sway.mul(1.5));
        const curtain = pow(line.mul(1.7).sin().abs().oneMinus(), float(3.2));
        const rays = mx_fractal_noise_float(vec2(line.mul(9), at.y.mul(0.4)), 3)
          .mul(0.5)
          .add(0.75);
        const share = curtain
          .mul(rays)
          .mul(smoothstep(0.12, 0.34, height))
          .mul(smoothstep(0.95, 0.5, height));
        const tone = mix(toLight(color), toLight(second), smoothstep(0.3, 0.75, height));
        sky.addAssign(tone.mul(share).mul(strength));
      }
    }

    look.planets.forEach((planet, index) => {
      sky.assign(addPlanet(sky, direction, sunAt, planet, index * 13 + 2));
    });

    // The disc itself blooms
    sky.addAssign(sunColor.mul(smoothstep(0.99945, 0.9997, towardsSun)).mul(look.sun.strength));

    const { clouds } = look;
    if (clouds.cover > 0) {
      // On a dome instead of a plane, or they would be squeezed into lines at the horizon
      const plane = direction.xz.div(height.add(0.16)).toVar();
      const stretched = vec2(plane.x, plane.y.mul(1 - clouds.streaks * 0.72)).toVar();
      const drift = mx_fractal_noise_float(stretched.mul(0.55), 3);
      const billows = mx_fractal_noise_float(
        vec3(stretched.mul(1.25).add(drift.mul(0.5)), 1.7),
        6
      ).toVar();
      const threshold = 0.42 - clouds.cover * 0.85;
      const density = smoothstep(threshold, threshold + 0.42, billows).toVar();
      // Thick parts are dark below, and thin edges near the sun light up
      const lift = mx_fractal_noise_float(
        vec3(stretched.mul(1.25).add(drift.mul(0.5)).add(vec2(sunAt.x, sunAt.z).mul(0.16)), 1.7),
        5
      );
      const shade = smoothstep(-0.35, 0.4, billows.sub(lift).add(0.05)).toVar();
      const body = mix(toLight(clouds.shade), toLight(clouds.light), shade);
      const lining = sunColor
        .mul(pow(towardsSun, float(9)))
        .mul(density.oneMinus())
        .mul(1.3);
      const share = density.mul(clouds.opacity).mul(smoothstep(0.015, 0.16, height));
      sky.assign(mix(sky, body.add(lining), share));
    }

    sky.assign(addMountains(sky, direction, look));
    // Where the ground ends in dust
    const dust = toLight(look.haze);
    sky.assign(mix(sky, dust, smoothstep(0.05, -0.006, direction.y).mul(0.9)));
    sky.assign(mix(sky, dust, smoothstep(0.004, -0.006, direction.y)));
    return sky.mul(look.brightness);
  }, 'vec3')() as unknown as Vec3Node;
}

export type { FloatNode, Vec3Node };
