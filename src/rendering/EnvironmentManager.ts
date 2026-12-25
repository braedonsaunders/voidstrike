import * as THREE from 'three/webgpu';
import { pilotBody, usePilotStore } from '@/store/pilotStore';
import type { MapData } from '@/data/maps';
import type { GraphicsSettings } from '@/data/graphicsSettings';
import { BIOMES, type BiomeConfig } from './Biomes';
import { DecorationField } from './DecorationField';
import { GroundCover } from './GroundCover';
import { getGroundTextures, setGroundSharpness } from './groundTextures';
import { SceneLights } from './SceneLights';
import { setModelGroundView } from './models/ModelMaterial';
import { paintSky } from './sky/paintSky';
import { SKIES } from './sky/skyLooks';
import { SkyPicture } from './sky/SkyPicture';
import { SkyLight } from './SkyLight';
import { Sun, type ViewBounds } from './Sun';
import { Terrain } from './Terrain';
import { getBorderColor, TSLMapBorderFog } from './tsl/MapBorderFog';
import { Water } from './water/Water';
import { Weather } from './Weather';

const SKY_SIZE = [4096, 1024] as const;
/** In meters. Whoever stands on the ground sees much further than from above. */
const GROUND_HAZE = { near: 55, far: 460 };
/** How many times as far as usual one can see where there is no haze. */
const CLEAR_AIR = 6;
/** The dark around the map goes away at this share of the way down. */
const BORDER_UNTIL = 0.35;

const NOBODY: readonly number[] = [];
const _haze = new THREE.Color();

/** Draw commands that use a resource can still be on their way when it is removed. */
const DISPOSE_DELAY_MS = 100;

/**
 * EnvironmentManager - Everything on a map that is not an entity: the ground,
 * scenery, water, weather and light.
 */
export class EnvironmentManager {
  public readonly terrain: Terrain;
  public readonly biome: BiomeConfig;
  public readonly lights: SceneLights;

  private readonly sun: Sun;
  private readonly sky: SkyLight;
  private readonly water: Water;
  private readonly weather: Weather | null;
  private readonly decorations: DecorationField;
  private unitsOnGround: readonly number[] = [];
  private readonly groundCover: GroundCover;
  private readonly borderFog: TSLMapBorderFog;
  private detailDistance = 1;
  /** Only for those who stand on the ground. Nobody else ever sees it. */
  private skyPicture: SkyPicture | null = null;
  private groundView = 0;
  private hazeAmount = 1;
  /** Always the same one, because every material is made for the one it has seen. */
  private readonly fog = new THREE.Fog(0xffffff);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGPURenderer,
    public readonly map: MapData,
    settings: GraphicsSettings,
    /** Another time of day than usual. */
    mood: Partial<Pick<BiomeConfig, 'light' | 'haze' | 'weather'>> = {}
  ) {
    this.biome = { ...BIOMES[map.biome || 'grassland'], ...mood };
    // The fog at the map's edges fades into this
    scene.background = getBorderColor(this.biome.haze.color);

    this.sun = new Sun(scene, this.biome.light);
    this.sky = new SkyLight(renderer, scene, this.biome.light);
    this.lights = new SceneLights(scene, settings.dynamicLights);

    setGroundSharpness(getGroundTextures(map.biome ?? 'grassland'), settings.surfaceDetail ? 8 : 2);
    this.terrain = new Terrain({ mapData: map });
    this.water = new Water(map, this.biome, this.terrain);
    this.terrain.water = this.water.surface;
    this.groundCover = new GroundCover(scene, map, this.terrain);
    this.borderFog = new TSLMapBorderFog(map, this.biome.haze.color, this.biome.chasm);
    this.decorations = new DecorationField(
      map,
      (x, y) => this.terrain.getHeightAt(x, y),
      (x, y) => this.terrain.getWaterDepth(x, y),
      this.lights
    );
    scene.add(this.terrain.mesh, this.borderFog.mesh, this.decorations.group);
    if (this.water.mesh) scene.add(this.water.mesh);

    this.weather = this.biome.weather === 'none' ? null : new Weather(this.biome.weather);
    if (this.weather) scene.add(this.weather.sprites);

    this.applySettings(settings);
  }

  public applySettings(settings: GraphicsSettings): void {
    this.sun.setShadowQuality(settings.shadows);
    this.sky.setDetail(settings.surfaceDetail);
    this.terrain.setDetail(settings.surfaceDetail);
    this.water.setDetail(settings.surfaceDetail);
    this.lights.setMaxLights(settings.dynamicLights);
    this.weather?.setAmount(settings.particles);
    this.groundCover.setAmount(settings.groundCover);
    this.setHaze(settings.haze);
    this.detailDistance = settings.detailDistance;
  }

  /** `focus` is the point on the ground that the camera looks at. */
  public update(
    deltaSeconds: number,
    gameTime: number,
    focus: THREE.Vector3,
    view: ViewBounds,
    camera: THREE.Camera
  ): void {
    this.sun.update(view, focus);
    this.lights.update(deltaSeconds, focus);
    this.water.update(deltaSeconds, focus);
    this.weather?.update(focus);
    this.groundCover.update(focus);
    this.borderFog.update(gameTime);
    // Nobody hides behind a tree from somebody who stands next to it. But somebody who is seen
    // from behind wants to see themselves
    const { isFromOutside } = usePilotStore.getState();
    const seen = isFromOutside ? [pilotBody.x, pilotBody.y] : NOBODY;
    const hidden = this.groundView > 0 ? seen : this.unitsOnGround;
    this.decorations.update(deltaSeconds, camera, this.detailDistance, hidden);
  }

  /** Trees fade in front of these, given as x and y of one after the other. */
  public setUnitsOnGround(units: readonly number[]): void {
    this.unitsOnGround = units;
  }

  /** For views that never get to see where the map ends. */
  public removeBorder(): void {
    this.borderFog.mesh.removeFromParent();
  }

  /** Everything around that metal reflects. */
  public getSkyTexture(): THREE.Texture {
    return this.sky.texture;
  }

  public getSunDirection(): THREE.Vector3 {
    return this.sun.getDirection();
  }

  /**
   * How far down somebody looks along the ground instead of down on it, 0-1. That takes a
   * sky and other air.
   */
  public setGroundView(amount: number): void {
    if (amount === this.groundView) return;
    const wasOnGround = this.groundView > 0;
    this.groundView = amount;
    setModelGroundView(amount);
    const isOnGround = amount > 0;
    if (isOnGround !== wasOnGround) this.showSky(isOnGround);
    // By then it is out of sight, either way
    this.borderFog.mesh.visible = amount < BORDER_UNTIL;
    this.setHaze(this.hazeAmount);
  }

  public getGroundView(): number {
    return this.groundView;
  }

  /** Of the air close to the ground. */
  public getHazeColor(): THREE.Color {
    const { haze, brightness } = SKIES[this.map.biome ?? 'grassland'];
    return _haze.set(haze).multiplyScalar(brightness);
  }

  private showSky(isVisible: boolean): void {
    const look = SKIES[this.map.biome ?? 'grassland'];
    if (isVisible && !this.skyPicture) {
      this.skyPicture = new SkyPicture(
        this.renderer,
        (direction) => paintSky(look, direction),
        SKY_SIZE
      );
      this.skyPicture.render();
    }
    if (isVisible) this.scene.add(this.skyPicture!.mesh);
    else this.skyPicture?.mesh.removeFromParent();
    this.scene.background = isVisible
      ? new THREE.Color(look.haze)
      : getBorderColor(this.biome.haze.color);
  }

  private setHaze(amount: number): void {
    this.hazeAmount = amount;
    const { fog, groundView } = this;
    const { color, near, far } = this.biome.haze;
    // Without any haze from above, it comes up from far away
    const from = amount > 0 ? 1 / amount : CLEAR_AIR;
    fog.color.set(color);
    fog.near = (this.map.fogNear ?? near) * from;
    fog.far = (this.map.fogFar ?? far) * from;
    if (groundView > 0) {
      // The ground has to end in the same color as the sky begins with
      fog.color.lerp(this.getHazeColor(), groundView);
      fog.near = THREE.MathUtils.lerp(fog.near, GROUND_HAZE.near, groundView);
      fog.far = THREE.MathUtils.lerp(fog.far, GROUND_HAZE.far, groundView);
    }
    this.scene.fog = groundView > 0 || amount > 0 ? fog : null;
  }

  /** How deep within living growth, in red, and within a power field, in green. */
  public setTerritory(picture: THREE.Texture | null): void {
    this.terrain.setTerritory(picture);
    this.groundCover.setGrowth(picture);
  }

  public dispose(): void {
    setModelGroundView(0);
    this.scene.environment = null;
    this.scene.fog = null;
    this.scene.remove(this.terrain.mesh, this.borderFog.mesh, this.decorations.group);
    this.water.mesh?.removeFromParent();
    this.weather?.sprites.removeFromParent();
    this.sun.dispose();
    this.lights.dispose();

    setTimeout(() => {
      this.terrain.dispose();
      this.water.dispose();
      this.weather?.dispose();
      this.groundCover.dispose();
      this.borderFog.dispose();
      this.decorations.dispose();
      this.sky.dispose();
      this.skyPicture?.dispose();
    }, DISPOSE_DELAY_MS);
  }
}
