import * as THREE from 'three/webgpu';
import type { MapData } from '@/data/maps';
import type { GraphicsSettings } from '@/data/graphicsSettings';
import { BIOMES, type BiomeConfig } from './Biomes';
import { DecorationField } from './DecorationField';
import { GroundCover } from './GroundCover';
import { SceneLights } from './SceneLights';
import { SkyLight } from './SkyLight';
import { Sun, type ViewBounds } from './Sun';
import { Terrain } from './Terrain';
import { getBorderColor, TSLMapBorderFog } from './tsl/MapBorderFog';
import { Water } from './Water';
import { Weather } from './Weather';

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

  constructor(
    private readonly scene: THREE.Scene,
    renderer: THREE.WebGPURenderer,
    private readonly map: MapData,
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

    this.terrain = new Terrain({ mapData: map });
    this.water = new Water(map, this.biome);
    this.groundCover = new GroundCover(scene, map, this.terrain);
    this.borderFog = new TSLMapBorderFog(map, this.biome.haze.color, this.biome.chasm);
    this.decorations = new DecorationField(
      map,
      (x, y) => this.terrain.getHeightAt(x, y),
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
    this.weather?.update(focus);
    this.groundCover.update(focus);
    this.borderFog.update(gameTime);
    this.decorations.update(deltaSeconds, camera, this.detailDistance, this.unitsOnGround);
  }

  /** Trees fade in front of these, given as x and y of one after the other. */
  public setUnitsOnGround(units: readonly number[]): void {
    this.unitsOnGround = units;
  }

  /** For views that never get to see where the map ends. */
  public removeBorder(): void {
    this.borderFog.mesh.removeFromParent();
  }

  public getSunDirection(): THREE.Vector3 {
    return this.sun.getDirection();
  }

  private setHaze(amount: number): void {
    if (amount === 0) {
      this.scene.fog = null;
      return;
    }
    const { color, near, far } = this.biome.haze;
    this.scene.fog = new THREE.Fog(
      color,
      (this.map.fogNear ?? near) / amount,
      (this.map.fogFar ?? far) / amount
    );
  }

  /** How deep within living growth, in red, and within a power field, in green. */
  public setTerritory(picture: THREE.Texture | null): void {
    this.terrain.setTerritory(picture);
    this.groundCover.setGrowth(picture);
  }

  public dispose(): void {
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
    }, DISPOSE_DELAY_MS);
  }
}
