import * as THREE from 'three/webgpu';
import type { GraphicsSettings } from '@/data/graphicsSettings';
import { EventBus } from '@/engine/core/EventBus';
import { isOnBattery } from '../battery';
import { FramePacer } from '../FramePacer';
import { AdaptiveResolution } from '../AdaptiveResolution';
import { BuildingRenderer } from '../BuildingRenderer';
import { CombatEffects } from '../effects/CombatEffects';
import { GroundMarks } from '../effects/GroundMarks';
import { Particles } from '../effects/Particles';
import { UnitTrails } from '../effects/UnitTrails';
import { EntityOverlays } from '../EntityOverlays';
import { EnvironmentManager } from '../EnvironmentManager';
import { updateModelTime } from '../models/ModelMaterial';
import { GameRenderPipeline } from '../tsl/GameRenderPipeline';
import { createWebGPURenderer } from '../tsl/WebGPURenderer';
import { SkyPicture } from '../sky/SkyPicture';
import { UnitRenderer } from '../UnitRenderer';

import { createHomeMap, RIDGE_Y } from './homeMap';
import { paintDusk } from './paintDusk';
import { Stage } from './Stage';

export const HOME_BIOME = 'volcanic';
/** Everything on the stage, so that nothing else has to be there before it opens. */
export const HOME_MODELS = [
  ...['trooper', 'breacher', 'devastator', 'colossus', 'valkyrie', 'lifter'],
  ...['ripper', 'spitter', 'ravager', 'behemoth'],
  ...['bastion', 'radar_array', 'supply_cache'],
  ...['rocks_large', 'rocks_small', 'rock_single', 'tree_dead', 'debris', 'ruined_wall'],
];

const EYE = new THREE.Vector3(87.5, 0, RIDGE_Y + 9.5);
const EYE_HEIGHT = 2.5;
const FOCUS = new THREE.Vector3(94, 0, RIDGE_Y - 14);
const FIELD_OF_VIEW = 36;
/** In meters, how far the camera drifts by itself, and how far it follows the mouse. */
const DRIFT = 1.1;
const PARALLAX = 1.5;
const MOUSE_SECONDS = 0.9;
const MAX_FPS = 60;
/** Where the menu should not be what makes a laptop warm. */
const CALM_FPS = 30;
/** Behind a menu, more than this is not worth the electricity. */
const MAX_PIXEL_RATIO = 1.5;

/** What can be seen of the sky on the widest screens, and how finely it is painted. */
const SKY_WINDOW = { aside: 0.95, facing: 0.27, lowest: -0.08, highest: 0.62 };
const SKY_SIZE = [2560, 940] as const;

const HAZE = 0xa04a26;
const SUN: [number, number, number] = [-0.75, 0.24, -0.62];

/** The battle behind the main menu, drawn with everything the game has. */
export class HomeScene {
  private readonly scene = new THREE.Scene();
  private readonly effects = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.3, 2000);
  private readonly eventBus = new EventBus();
  private readonly mouse = new THREE.Vector2();
  private readonly lag = new THREE.Vector2();
  private readonly focus = new THREE.Vector3();
  private readonly resolution = new AdaptiveResolution();
  private readonly pacer = new FramePacer();
  private readonly stage: Stage;
  private readonly sky: SkyPicture;
  private readonly parts: {
    environment: EnvironmentManager;
    units: UnitRenderer;
    buildings: BuildingRenderer;
    particles: Particles;
    marks: GroundMarks;
    combat: CombatEffects;
    trails: UnitTrails;
    overlays: EntityOverlays;
    pipeline: GameRenderPipeline;
  };
  private time = 0;
  private lastFrame = 0;
  private frameId = 0;

  /** Models and ground textures have to be loaded before. */
  public static async create(
    canvas: HTMLCanvasElement,
    settings: GraphicsSettings
  ): Promise<HomeScene> {
    const { renderer, gpuInfo } = await createWebGPURenderer({
      canvas,
      hasDynamicLights: settings.dynamicLights > 0,
      onDeviceLost: () => undefined,
    });
    return new HomeScene(canvas, renderer, settings, gpuInfo.isIntegrated);
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly renderer: THREE.WebGPURenderer,
    private readonly settings: GraphicsSettings,
    private readonly isFrugal: boolean
  ) {
    const { scene, eventBus } = this;
    // Pebbles are made to be seen from above
    const quality = { ...settings, groundCover: 0 };
    const environment = new EnvironmentManager(scene, renderer, createHomeMap(), quality, {
      light: {
        sunDirection: SUN,
        sunColor: 0xffa45c,
        sunIntensity: 9,
        skyColor: 0x7078b8,
        horizonColor: 0xffa066,
        groundColor: 0x4a2418,
        skyIntensity: 2.4,
        cloudShade: 0.15,
      },
      haze: { color: HAZE, near: 24, far: 135 },
      weather: 'embers',
    });
    const { terrain, lights } = environment;
    const getHeightAt = (x: number, y: number): number => terrain.getHeightAt(x, y);
    this.stage = new Stage(eventBus, getHeightAt);
    // Health bars and rings belong to the game, so this is never drawn
    const overlays = new EntityOverlays(new THREE.Scene());
    const particles = new Particles(this.effects, environment.getSunDirection());
    particles.setAmount(settings.particles);
    const marks = new GroundMarks(this.effects, getHeightAt);
    this.parts = {
      environment,
      overlays,
      particles,
      marks,
      units: new UnitRenderer(scene, eventBus, this.stage, terrain, overlays),
      buildings: new BuildingRenderer(scene, this.stage, terrain, overlays, particles, eventBus),
      combat: new CombatEffects(eventBus, particles, marks, lights, getHeightAt, (id) =>
        this.stage.getProjectilePosition(id)
      ),
      trails: new UnitTrails(this.stage, terrain, particles, lights),
      pipeline: new GameRenderPipeline(renderer, scene, this.effects, this.camera, settings, null),
    };
    environment.removeBorder();
    const haze = new THREE.Color(HAZE);
    scene.background = haze;
    const sun = new THREE.Vector3(...SUN).normalize();
    this.sky = new SkyPicture(
      renderer,
      (direction) => paintDusk(direction, sun, haze),
      SKY_SIZE,
      SKY_WINDOW
    );
    this.sky.render();
    scene.add(this.sky.mesh);
    this.focus.copy(FOCUS).setY(getHeightAt(FOCUS.x, FOCUS.z) + 2.6);

    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', this.followMouse);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

  private readonly resize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const { maxPixelRatio } = this.settings;
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, maxPixelRatio, MAX_PIXEL_RATIO)
    );
    this.renderer.setSize(width, height, false);
    this.parts.pipeline.updateResolution();
    this.camera.aspect = width / height;
    // Portrait screens would only see the middle of the line
    this.camera.fov = width > height ? FIELD_OF_VIEW : FIELD_OF_VIEW * 1.5;
    this.camera.updateProjectionMatrix();
  };

  private readonly followMouse = ({ clientX, clientY }: PointerEvent): void => {
    this.mouse.set(clientX / window.innerWidth - 0.5, clientY / window.innerHeight - 0.5);
  };

  private readonly handleVisibility = (): void => {
    if (document.hidden) this.stop();
    else this.start();
  };

  public start(): void {
    if (this.frameId) return;
    this.lastFrame = performance.now();
    this.frameId = requestAnimationFrame(this.draw);
  }

  public stop(): void {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
  }

  private readonly draw = (now: number): void => {
    this.frameId = requestAnimationFrame(this.draw);
    // A menu does not need more, and the fans will be grateful
    const isCalm = this.isFrugal || isOnBattery() || !document.hasFocus();
    const limit = isCalm ? CALM_FPS : MAX_FPS;
    if (!this.pacer.isDue(now, limit)) return;
    const share = this.resolution.measure(now - this.lastFrame, limit);
    if (share !== null) this.parts.pipeline.setResolutionShare(share);
    const deltaSeconds = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += deltaSeconds;
    this.moveCamera(deltaSeconds);

    const { environment, units, buildings, particles, marks, combat, trails, overlays, pipeline } =
      this.parts;
    updateModelTime(deltaSeconds);
    this.stage.update(deltaSeconds);
    overlays.begin(deltaSeconds);
    units.update(deltaSeconds, this.camera);
    buildings.update(deltaSeconds, this.camera);
    trails.update(deltaSeconds, this.camera);
    combat.update(deltaSeconds);
    particles.update(deltaSeconds);
    marks.update(deltaSeconds);
    const { x, z } = this.focus;
    const view = { minX: x - 55, maxX: x + 55, minZ: z - 60, maxZ: z + 40 };
    environment.update(deltaSeconds, this.time, this.focus, view, this.camera);
    pipeline.render();
  };

  private moveCamera(deltaSeconds: number): void {
    this.lag.lerp(this.mouse, 1 - Math.exp(-deltaSeconds / MOUSE_SECONDS));
    const { terrain } = this.parts.environment;
    const x = EYE.x + Math.sin(this.time * 0.09) * DRIFT + this.lag.x * PARALLAX * 2;
    const z = EYE.z + Math.cos(this.time * 0.07) * DRIFT * 0.6;
    const ground = terrain.getHeightAt(x, z);
    const y = ground + EYE_HEIGHT + Math.sin(this.time * 0.13) * 0.25 - this.lag.y * PARALLAX;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.focus);
    this.camera.updateMatrixWorld();
  }

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointermove', this.followMouse);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    const { environment, ...others } = this.parts;
    for (const part of Object.values(others)) if ('dispose' in part) part.dispose();
    this.sky.dispose();
    environment.dispose();
    this.renderer.dispose();
    this.canvas.width = this.canvas.height = 1;
  }
}
