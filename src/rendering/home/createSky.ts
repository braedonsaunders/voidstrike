import * as THREE from 'three/webgpu';
import {
  Fn,
  dot,
  float,
  max,
  mix,
  mx_fractal_noise_float,
  mx_worley_noise_float,
  normalize,
  positionLocal,
  pow,
  smoothstep,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

const RADIUS = 900;

/** Dusk above the valley: a low sun, torn clouds, stars and a planet with a ring. */
export function createSky(sunDirection: THREE.Vector3, hazeColor: THREE.Color): THREE.Mesh {
  const haze = vec3(hazeColor.r, hazeColor.g, hazeColor.b);
  const material = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sun = vec3(sunDirection.x, sunDirection.y, sunDirection.z);
  const planet = new THREE.Vector3(0.13, 0.215, -1).normalize();
  const planetRight = new THREE.Vector3(0, 1, 0).cross(planet).normalize().negate();
  const planetUp = planet.clone().cross(planetRight).normalize();

  material.colorNode = Fn(() => {
    const direction = normalize(positionLocal).toVar();
    const height = direction.y.max(0).toVar();
    const towardsSun = max(dot(direction, sun), 0).toVar();

    const low = mix(vec3(0.34, 0.075, 0.03), vec3(1.25, 0.46, 0.14), pow(towardsSun, float(3)));
    const sky = mix(
      low,
      vec3(0.03, 0.022, 0.06),
      pow(height, float(0.42)).mul(1.25).min(1)
    ).toVar();
    sky.addAssign(vec3(1.5, 0.62, 0.22).mul(pow(towardsSun, float(18)).mul(0.9)));
    sky.addAssign(vec3(6, 3.6, 1.8).mul(smoothstep(0.9993, 0.9997, towardsSun)));

    const stars = smoothstep(0.07, 0.0, mx_worley_noise_float(direction.mul(95)));
    sky.addAssign(
      vec3(0.9, 0.95, 1.1)
        .mul(stars)
        .mul(smoothstep(0.16, 0.5, height))
    );

    // The planet is a disc whose lit side faces the sun
    const at = vec2(
      dot(direction, vec3(planetRight.x, planetRight.y, planetRight.z)),
      dot(direction, vec3(planetUp.x, planetUp.y, planetUp.z))
    ).toVar();
    const isAhead = dot(direction, vec3(planet.x, planet.y, planet.z)).greaterThan(0);
    const size = 0.105;
    const away = at.length().div(size).toVar();
    const bulge = float(1).sub(away.mul(away)).max(0).sqrt();
    const lit = dot(vec3(at.div(size), bulge), vec3(-0.62, 0.05, 0.42)).max(0);
    const bands = mx_fractal_noise_float(vec2(at.x.mul(5), at.y.mul(46).add(at.x.mul(6))), 3);
    const surface = mix(vec3(0.62, 0.27, 0.15), vec3(0.95, 0.62, 0.38), bands.mul(0.5).add(0.5));
    const disc = smoothstep(1, 0.985, away).mul(isAhead.select(float(1), float(0)));
    const clearness = smoothstep(0.02, 0.3, height).mul(0.55).add(0.4);
    sky.assign(mix(sky, surface.mul(lit).mul(1.5).add(sky.mul(0.35)), disc.mul(clearness)));

    const tilted = vec2(at.x.mul(0.96).add(at.y.mul(0.28)), at.y.mul(0.96).sub(at.x.mul(0.28)));
    const ring = vec2(tilted.x, tilted.y.mul(5.4)).length().div(size).toVar();
    const grooves = mx_fractal_noise_float(vec2(ring.mul(17), 3), 2)
      .mul(0.4)
      .add(0.7);
    const isInFront = tilted.y.lessThan(0).select(float(1), smoothstep(0.99, 1.01, away));
    const ringShare = smoothstep(1.32, 1.38, ring)
      .mul(smoothstep(2.15, 2.05, ring))
      .mul(grooves)
      .mul(isInFront)
      .mul(isAhead.select(float(1), float(0)));
    sky.addAssign(vec3(0.7, 0.42, 0.26).mul(ringShare).mul(clearness).mul(0.42));

    const clouds = mx_fractal_noise_float(
      vec2(direction.x.div(height.add(0.12)), direction.z.div(height.add(0.12)).mul(0.35)).mul(1.5),
      5
    );
    const cover = smoothstep(0.02, 0.5, clouds)
      .mul(smoothstep(0.02, 0.12, height))
      .toVar();
    const cloudLight = mix(
      vec3(0.09, 0.04, 0.06),
      vec3(1.5, 0.5, 0.18),
      pow(towardsSun, float(2.2))
    );
    sky.assign(mix(sky, cloudLight, cover.mul(0.62)));

    // Mountains on the other side of the valley
    const bearing = direction.x.div(direction.z.negate().max(0.05));
    const ridge = (scale: number, offset: number, high: number): THREE.Node<'float'> =>
      mx_fractal_noise_float(vec2(bearing.mul(scale), offset), 5)
        .abs()
        .oneMinus()
        .mul(high);
    const far = smoothstep(0.004, 0, direction.y.sub(ridge(1.6, 4, 0.085)));
    const near = smoothstep(0.004, 0, direction.y.sub(ridge(2.6, 9, 0.055)));
    sky.assign(mix(sky, low.mul(0.5).add(vec3(0.03, 0.014, 0.022)), far));
    sky.assign(mix(sky, low.mul(0.2).add(vec3(0.022, 0.01, 0.014)), near));
    // Where the valley ends in dust
    sky.assign(mix(sky, haze, smoothstep(0.05, -0.004, direction.y).mul(0.85)));
    sky.assign(mix(sky, haze, smoothstep(0.004, -0.004, direction.y)));
    return vec4(sky, 1);
  }, 'vec4')();

  const sky = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 48, 24), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}
