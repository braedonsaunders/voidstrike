import * as THREE from 'three/webgpu';
import {
  float,
  interleavedGradientNoise,
  mix,
  renderOutput,
  saturation,
  screenCoordinate,
  smoothstep,
  texture,
  uniform,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import { getClipSpeeds, getModelSize, MODELS } from '@/data/models';
import { RENDER_ORDER } from '@/data/rendering.config';
import { ClipPlayer } from './models/BakedAnimation';
import { GaitPlayer } from './models/gait';
import { MachinePlayer } from './models/machine';
import { ModelBatches } from './models/ModelBatch';
import { getModel, getModelLevel } from './models/ModelLibrary';

export interface PortraitSubject {
  entityId: number;
  /** Of a unit, building or resource. */
  modelId: string;
  color: THREE.Color;
  /** 0-1. */
  damage: number;
  /** What the light behind it is like. */
  race: string;
}

const FIELD_OF_VIEW = 26;
/** In meters. No soldier is as tall. */
const WALKER_HEIGHT = 2.3;
/** Seen a little from the side, as people are painted. */
const VIEW_ANGLE = 0.5;
/** Buildings and vehicles are walked around once in this time. */
const TURN_SECONDS = 24;
const SECONDS_BETWEEN_MOVES = [7, 13] as const;
const CLIPS = {
  idle: ['idle_rifle', 'idle'],
  move: ['attack', 'shoot', 'work', 'walk'],
} as const;

const BACKDROPS: Record<string, [r: number, g: number, b: number]> = {
  dominion: [0.035, 0.06, 0.1],
  synthesis: [0.02, 0.085, 0.08],
  swarm: [0.1, 0.03, 0.022],
};

const _matrix = new THREE.Matrix4();
const _center = new THREE.Vector3();

/**
 * Portrait - A small second scene with whoever is selected, drawn on top of the
 * finished picture, into the window that the console leaves open for it.
 */
export class Portrait {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.05, 200);
  private readonly batches = new ModelBatches(this.scene, RENDER_ORDER.UNIT);
  private readonly target = new THREE.RenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  private readonly backdrop: THREE.Mesh;
  private readonly glow = new THREE.PointLight(0xffffff, 6);
  private readonly output: THREE.RenderPipeline;
  private readonly uBackdrop = uniform(new THREE.Color());
  private modelId = '';
  private entityId = -1;
  private player: ClipPlayer | GaitPlayer | MachinePlayer | null = null;
  private time = 0;
  private nextMove = 5;
  private moveEnds = 0;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    environment: THREE.Texture | null
  ) {
    const key = new THREE.DirectionalLight(0xfff1dc, 3.4);
    key.position.set(2, 3, 2.5);
    const rim = new THREE.DirectionalLight(0x9cc4ff, 4);
    rim.position.set(-3, 2, -2);
    this.scene.add(key, rim, this.glow);
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.7;

    const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, fog: false });
    const fromCenter = uv()
      .sub(vec3(0.5, 0.45, 0).xy)
      .length();
    material.colorNode = mix(
      this.uBackdrop,
      vec3(0.002, 0.003, 0.006),
      smoothstep(0.05, 0.6, fromCenter)
    );
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    this.backdrop.renderOrder = -100;
    this.camera.add(this.backdrop);
    this.scene.add(this.camera);

    this.output = new THREE.RenderPipeline(renderer);
    this.output.outputColorTransform = false;
    const image = texture(this.target.texture);
    const film = renderOutput(
      vec4(image.rgb.mul(1.3), 1),
      THREE.AgXToneMapping,
      THREE.SRGBColorSpace
    );
    const color = saturation(film.rgb, float(1.2)).sub(0.42).mul(1.3).add(0.42);
    // A monitor, not a window
    const lines = screenCoordinate.y.mul(0.5).fract().step(0.5).mul(0.028).oneMinus();
    const grain = interleavedGradientNoise(screenCoordinate).sub(0.5).mul(0.02);
    this.output.outputNode = vec4(color.mul(lines).add(grain), 1);
  }

  private setSubject({ modelId, entityId, race }: PortraitSubject): void {
    this.uBackdrop.value.setRGB(...(BACKDROPS[race] ?? BACKDROPS.dominion));
    this.entityId = entityId;
    if (modelId === this.modelId) return;
    this.modelId = modelId;
    this.moveEnds = 0;
    this.nextMove = this.time + SECONDS_BETWEEN_MOVES[0];
    const animation = getModel(modelId)?.animation;
    const gait = MODELS[modelId]?.gait;
    if (animation) {
      this.player = new ClipPlayer(animation);
      this.player.play(CLIPS.idle, true);
    } else if (gait) this.player = new GaitPlayer(gait, 0);
    else this.player = MODELS[modelId]?.machine ? new MachinePlayer() : null;
  }

  private animate(deltaSeconds: number): void {
    const { player, time } = this;
    if (time > this.nextMove) {
      const [min, max] = SECONDS_BETWEEN_MOVES;
      this.nextMove = time + min + Math.random() * (max - min);
      this.moveEnds = time + 1.4;
      if (player instanceof MachinePlayer) player.shootAt((Math.random() - 0.5) * 1.6);
    }
    const isMoving = time < this.moveEnds;
    if (player instanceof ClipPlayer) {
      // Nobody walks out of their own portrait
      player.play(isMoving && getClipSpeeds(this.modelId) ? CLIPS.move.slice(0, 3) : CLIPS.idle);
      player.update(deltaSeconds, 1, 0.3);
    } else if (player instanceof GaitPlayer) player.update(deltaSeconds, 0, isMoving ? 0.7 : 0);
    else player?.update(deltaSeconds, 0, 0);
  }

  /** Soldiers and creatures show their face, everything else is shown as a whole. */
  private placeCamera(aspect: number): void {
    const { length, width, height } = getModelSize(this.modelId);
    const isPerson = this.player instanceof ClipPlayer;
    const isCreature = this.player instanceof GaitPlayer;
    const turn = (this.time / TURN_SECONDS) * Math.PI * 2;
    const sway = Math.sin(this.time * 0.35) * 0.12;
    const angle = isPerson || isCreature ? VIEW_ANGLE + sway : turn;
    const half = Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));

    let shown: number;
    let elevation: number;
    if (isPerson) {
      // A walker has no face, so more of it is shown
      const isWalker = height > WALKER_HEIGHT;
      _center.set(0.04 * height, height * (isWalker ? 0.62 : 0.81), 0);
      shown = height * (isWalker ? 0.95 : 0.52);
      elevation = 0.06;
    } else {
      const around = Math.hypot(length, width);
      _center.set(isCreature ? length * 0.24 : 0, height * (isCreature ? 0.56 : 0.48), 0);
      shown = Math.max(height * 1.15, (around * (isCreature ? 0.74 : 1.08)) / Math.min(1, aspect));
      elevation = isCreature ? 0.24 : 0.42;
    }
    const distance = shown / 2 / half;
    this.camera.aspect = aspect;
    this.camera.near = distance * 0.1;
    this.camera.far = distance * 12;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(
      _center.x + Math.cos(angle) * Math.cos(elevation) * distance,
      _center.y + Math.sin(elevation) * distance,
      _center.z + Math.sin(angle) * Math.cos(elevation) * distance
    );
    this.camera.lookAt(_center);
    const depth = distance * 8;
    this.backdrop.position.set(0, 0, -depth);
    this.backdrop.scale.set(depth * half * 2.2 * aspect, depth * half * 2.2, 1);
    this.glow.position.copy(this.camera.position).multiplyScalar(0.6);
    this.glow.intensity = distance * distance * 0.8;
  }

  /** `window` is where it goes on the screen, in CSS pixels. */
  public render(deltaSeconds: number, subject: PortraitSubject, window: DOMRect): void {
    const { renderer, target } = this;
    if (window.width < 8 || window.height < 8) return;
    this.time += deltaSeconds;
    this.setSubject(subject);
    this.animate(deltaSeconds);
    this.placeCamera(window.width / window.height);

    this.batches.begin();
    this.batches.add(this.modelId, getModelLevel(this.modelId, 0), _matrix, {
      color: subject.color,
      damage: subject.damage,
      player: this.player ?? undefined,
      id: this.entityId,
    });
    this.batches.end();

    const ratio = renderer.getPixelRatio();
    const width = Math.round(window.width * ratio);
    const height = Math.round(window.height * ratio);
    if (target.width !== width || target.height !== height) target.setSize(width, height);

    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);

    const size = renderer.getSize(new THREE.Vector2());
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setViewport(window.x, window.y, window.width, window.height);
    this.output.render();
    renderer.setViewport(0, 0, size.x, size.y);
    renderer.autoClear = autoClear;
  }

  public dispose(): void {
    this.batches.dispose();
    this.target.dispose();
    this.output.dispose();
    this.backdrop.geometry.dispose();
    (this.backdrop.material as THREE.Material).dispose();
  }
}
