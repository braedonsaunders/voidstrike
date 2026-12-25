import * as THREE from 'three/webgpu';
import {
  atan,
  cos,
  float,
  normalize,
  positionLocal,
  sin,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Vec3Node } from './paintSky';

/** The part of the sky that is painted, in radians. */
interface Window {
  /** To the left and right of where `facing` looks. All around is PI. */
  aside: number;
  facing: number;
  lowest: number;
  highest: number;
}

const EVERYWHERE: Window = {
  aside: Math.PI,
  facing: 0,
  lowest: -0.1,
  highest: Math.PI / 2,
};
const RADIUS = 900;

/**
 * SkyPicture - A sky that is painted once and then only looked at.
 *
 * Working out clouds and mountains for every pixel of every frame would cost more than the
 * battle below them.
 */
export class SkyPicture {
  public readonly mesh: THREE.Mesh;
  private readonly target: THREE.RenderTarget;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    /** The light that comes from a direction. */
    private readonly paint: (direction: Vec3Node) => Vec3Node,
    size: readonly [width: number, height: number],
    private readonly window: Window = EVERYWHERE
  ) {
    this.target = new THREE.RenderTarget(...size, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const picture = this.target.texture;
    const isAround = window.aside === Math.PI;
    picture.wrapS = isAround ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;

    const material = new THREE.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const direction = normalize(positionLocal).toVar();
    const { aside, facing, lowest, highest } = window;
    const turned = facing === 0 ? direction : rotate(direction, -facing);
    const across = atan(turned.x, turned.z.negate())
      .div(aside * 2)
      .add(0.5);
    const up = direction.y
      .asin()
      .sub(lowest)
      .div(highest - lowest);
    // Explicit, because the angle jumps where the picture closes behind you
    material.colorNode = vec4(texture(picture, vec2(across, up)).level(float(0)).rgb, 1);
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 48, 24), material);
    this.mesh.frustumCulled = false;
    // After everything solid, so that nothing is painted that is covered anyway
    this.mesh.renderOrder = 1;
  }

  /** Has to be called once, before the first frame. */
  public render(): void {
    const { aside, facing, lowest, highest } = this.window;
    const angle = uv()
      .x.sub(0.5)
      .mul(aside * 2)
      .add(facing);
    const elevation = uv()
      .y.mul(highest - lowest)
      .add(lowest);
    const flat = cos(elevation);
    const direction = vec3(sin(angle).mul(flat), sin(elevation), cos(angle).mul(flat).negate());
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(this.paint(direction as unknown as Vec3Node), 1);
    const quad = new THREE.QuadMesh(material);
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    quad.render(this.renderer);
    this.renderer.setRenderTarget(before);
    material.dispose();
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.target.dispose();
  }
}

function rotate(direction: Vec3Node, angle: number): Vec3Node {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return vec3(
    direction.x.mul(c).sub(direction.z.negate().mul(-s)),
    direction.y,
    direction.x.mul(s).add(direction.z.mul(c))
  ) as unknown as Vec3Node;
}
