import * as THREE from 'three/webgpu';
import { attribute, color as colorNode } from 'three/tsl';
import { RENDER_ORDER } from '@/data/rendering.config';

/** Places of the blade that are remembered, and how many steps are drawn between two. */
const PLACES = 9;
const STEPS = 4;
const ROWS = (PLACES - 1) * STEPS + 1;
/** Along the blade: from close to the fist to the tip. In meters. */
const ENDS = [0.14, 0.84];

const _curve = new THREE.Vector3();

/** The light that hangs in the air for a moment where a blade has just been. */
export class BladeTrail {
  private readonly mesh: THREE.Mesh;
  private readonly places: { inner: THREE.Vector3; outer: THREE.Vector3; heat: number }[] = [];
  private readonly positions = new Float32Array(ROWS * 2 * 3);
  private readonly heats = new Float32Array(ROWS * 2);

  constructor(scene: THREE.Scene, color: THREE.UniformNode<'color', THREE.Color>) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('aHeat', new THREE.BufferAttribute(this.heats, 1));
    const index: number[] = [];
    for (let row = 0; row < ROWS - 1; row++) {
      const at = row * 2;
      index.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
    }
    geometry.setIndex(index);
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.transparent = true;
    material.depthWrite = false;
    material.blending = THREE.AdditiveBlending;
    material.colorNode = colorNode(color).mul(attribute<'float'>('aHeat', 'float'));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = RENDER_ORDER.HANDS + 1;
    scene.add(this.mesh);
  }

  /** Call once per frame. `heat` is 0 for a blade that is only held. */
  public follow(blade: THREE.Matrix4, heat: number): void {
    const { places } = this;
    const place = places.length === PLACES ? places.pop()! : createPlace();
    place.inner.set(ENDS[0], 0, 0).applyMatrix4(blade);
    place.outer.set(ENDS[1], 0.05, 0).applyMatrix4(blade);
    // Triangles without any width would show as dotted lines
    const moved = places.length > 0 ? place.outer.distanceTo(places[0].outer) : 0;
    place.heat = heat * THREE.MathUtils.smoothstep(moved, 0.004, 0.02);
    places.unshift(place);
    this.mesh.visible = places.length === PLACES && places.some(({ heat: left }) => left > 0);
    if (this.mesh.visible) this.draw();
  }

  /** Smooth curves through all places, brightest at the blade and at its tip. */
  private draw(): void {
    const { places, positions, heats } = this;
    for (let row = 0; row < ROWS; row++) {
      const at = Math.min(PLACES - 2, Math.floor(row / STEPS));
      const t = row / STEPS - at;
      const [a, b, c, d] = [at - 1, at, at + 1, at + 2].map(
        (index) => places[THREE.MathUtils.clamp(index, 0, PLACES - 1)]
      );
      const age = row / (ROWS - 1);
      const heat = THREE.MathUtils.lerp(b.heat, c.heat, t) * (1 - age) ** 1.7;
      curve(a.inner, b.inner, c.inner, d.inner, t).toArray(positions, row * 6);
      curve(a.outer, b.outer, c.outer, d.outer, t).toArray(positions, row * 6 + 3);
      heats[row * 2] = 0;
      heats[row * 2 + 1] = heat * heat * 1.5;
    }
    const { attributes } = this.mesh.geometry;
    attributes.position.needsUpdate = true;
    attributes.aHeat.needsUpdate = true;
  }

  public hide(): void {
    this.places.length = 0;
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const createPlace = (): { inner: THREE.Vector3; outer: THREE.Vector3; heat: number } => ({
  inner: new THREE.Vector3(),
  outer: new THREE.Vector3(),
  heat: 0,
});

/** Catmull-Rom, from `b` to `c`. */
function curve(
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  t: number
): THREE.Vector3 {
  return _curve
    .copy(b)
    .multiplyScalar(2)
    .addScaledVector(_term.subVectors(c, a), t)
    .addScaledVector(
      _term.copy(a).multiplyScalar(2).addScaledVector(b, -5).addScaledVector(c, 4).sub(d),
      t * t
    )
    .addScaledVector(
      _term.copy(b).multiplyScalar(3).sub(a).addScaledVector(c, -3).add(d),
      t * t * t
    )
    .multiplyScalar(0.5);
}
const _term = new THREE.Vector3();
