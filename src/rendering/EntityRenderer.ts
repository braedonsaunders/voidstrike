import * as THREE from 'three/webgpu';
import type { GraphicsSettings } from '@/data/graphicsSettings';
import { getModelSize } from '@/data/models';
import type { Health } from '@/engine/components/Health';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { Velocity } from '@/engine/components/Velocity';
import type { EventBus } from '@/engine/core/EventBus';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { BuildingRenderer } from './BuildingRenderer';
import { AbilityEffects } from './effects/AbilityEffects';
import { CombatEffects } from './effects/CombatEffects';
import { GroundMarks } from './effects/GroundMarks';
import { Particles } from './effects/Particles';
import { MilestoneEffects } from './effects/MilestoneEffects';
import { StatusEffects } from './effects/StatusEffects';
import { Tracks } from './effects/Tracks';
import { UnitTrails } from './effects/UnitTrails';
import { EntityOverlays } from './EntityOverlays';
import type { EnvironmentManager } from './EnvironmentManager';
import { updateModelTime } from './models/ModelMaterial';
import { OrderMarkers } from './OrderMarkers';
import { OrderPaths } from './OrderPaths';
import { RangeRings } from './RangeRings';
import { ResourceRenderer } from './ResourceRenderer';
import { TerritoryLayer } from './TerritoryLayer';
import { UnitRenderer } from './UnitRenderer';
import { isSteered, pilotBody } from '@/store/pilotStore';
import { WatchTowers } from './WatchTowers';
import type { Hull, WaterSurface } from './water/WaterSurface';

/** What bursts higher above the water than this, in meters, leaves it alone. */
const SPLASH_HEIGHT = 2.2;
const UP = new THREE.Vector3(0, 1, 0);
const _splash = new THREE.Vector3();

/**
 * EntityRenderer - Draws everything that takes part in the match, and what it
 * does to its surroundings.
 */
export class EntityRenderer {
  private readonly overlays: EntityOverlays;
  private readonly particles: Particles;
  private readonly marks: GroundMarks;
  private readonly units: UnitRenderer;
  private readonly buildings: BuildingRenderer;
  private readonly resources: ResourceRenderer;
  private readonly combat: CombatEffects;
  private readonly abilities: AbilityEffects;
  private readonly status: StatusEffects;
  private readonly milestones: MilestoneEffects;
  private readonly trails: UnitTrails;
  private readonly tracks: Tracks;
  private readonly orders: OrderPaths;
  private readonly orderMarkers: OrderMarkers;
  private readonly ranges: RangeRings;
  private readonly towers: WatchTowers;
  private readonly territory: TerritoryLayer;

  constructor(
    scene: THREE.Scene,
    /** Laid over the finished picture. Nothing in it can hide behind something by itself. */
    effectsScene: THREE.Scene,
    private readonly world: IWorldProvider,
    eventBus: EventBus,
    private readonly environment: EnvironmentManager,
    settings: GraphicsSettings
  ) {
    const { terrain, lights } = environment;
    const getHeightAt = (x: number, y: number): number => terrain.getHeightAt(x, y);
    this.overlays = new EntityOverlays(effectsScene);
    this.particles = new Particles(effectsScene, environment.getSunDirection());
    const { water } = terrain;
    const isWater = ({ x, y, z }: THREE.Vector3): boolean =>
      water !== null && water.isWater(x, z) && y < getHeightAt(x, z) + SPLASH_HEIGHT;
    this.marks = new GroundMarks(effectsScene, getHeightAt, (x, y, radius) => {
      if (!water?.isWater(x, y)) return false;
      if (radius > 0) this.splash(water, x, y, radius);
      return true;
    });
    this.units = new UnitRenderer(scene, eventBus, world, terrain, this.overlays);
    this.buildings = new BuildingRenderer(
      scene,
      world,
      terrain,
      this.overlays,
      this.particles,
      eventBus
    );
    this.resources = new ResourceRenderer(
      scene,
      effectsScene,
      world,
      terrain,
      this.overlays,
      this.particles,
      lights
    );
    this.combat = new CombatEffects(
      eventBus,
      this.particles,
      this.marks,
      lights,
      getHeightAt,
      (entityId) => RenderStateWorldAdapter.getInstance().getProjectilePosition(entityId),
      world,
      isWater
    );
    this.abilities = new AbilityEffects(
      eventBus,
      this.combat,
      this.particles,
      this.marks,
      lights,
      getHeightAt,
      world
    );
    this.status = new StatusEffects(world, this.particles, this.marks, lights, getHeightAt);
    this.milestones = new MilestoneEffects(
      eventBus,
      world,
      this.particles,
      this.marks,
      lights,
      getHeightAt
    );
    this.tracks = new Tracks(effectsScene, getHeightAt);
    this.trails = new UnitTrails(world, terrain, this.particles, lights, this.tracks);
    this.orders = new OrderPaths(eventBus, world, this.overlays, getHeightAt);
    this.orderMarkers = new OrderMarkers(eventBus, world, this.marks);
    this.ranges = new RangeRings(world, this.overlays, getHeightAt);
    this.towers = new WatchTowers(
      scene,
      terrain.mapData.watchTowers ?? [],
      this.overlays,
      getHeightAt,
      () => RenderStateWorldAdapter.getInstance().getWatchTowers()
    );
    this.territory = new TerritoryLayer(terrain.mapData, environment, world, () =>
      RenderStateWorldAdapter.getInstance().getTerritory()
    );
    this.applySettings(settings);
  }

  public applySettings({ particles }: GraphicsSettings): void {
    this.particles.setAmount(particles);
  }

  private splash(water: WaterSurface, x: number, y: number, radius: number): void {
    water.splash(x, y, radius);
    const root = Math.sqrt(radius);
    _splash.set(x, this.environment.terrain.getHeightAt(x, y) + 0.2, y);
    const options = {
      direction: UP,
      spread: 0.5,
      scale: 0.75 + root * 0.45,
      radius: radius * 0.35,
    };
    this.particles.emit('spray', _splash, 16 * root, options);
    this.particles.emit('mist', _splash, 6 * root, { ...options, scale: root * 1.1 });
  }

  /** Everything that lies in the water, to push it aside. */
  private setHulls(): void {
    const { water } = this.environment.terrain;
    if (!water) return;
    const hulls: Hull[] = [];
    for (const entity of this.world.getEntitiesWith('Transform', 'Unit')) {
      const unit = entity.get<Unit>('Unit');
      const at = entity.get<Transform>('Transform');
      if (!unit?.isNaval || !at) continue;
      if ((entity.get<Health>('Health')?.current ?? 1) <= 0) continue;
      const { x, y, rotation } = isSteered(entity.id) ? pilotBody : at;
      if (!water.isWater(x, y)) continue;
      const { length, width } = getModelSize(unit.unitId);
      const velocity = entity.get<Velocity>('Velocity');
      const speed = velocity ? Math.hypot(velocity.x, velocity.y) : 0;
      hulls.push({ x, y, heading: rotation, length, width, speed });
    }
    water.setHulls(hulls);
  }

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    this.setHulls();
    updateModelTime(deltaSeconds);
    this.overlays.begin(deltaSeconds);
    this.units.update(deltaSeconds, camera);
    this.environment.setUnitsOnGround(this.units.onGround);
    this.buildings.update(deltaSeconds, camera);
    this.resources.update(deltaSeconds, camera);
    this.orders.update();
    this.ranges.update();
    this.towers.update(deltaSeconds);
    this.overlays.end();
    this.trails.update(deltaSeconds, camera);
    this.territory.update(deltaSeconds);
    this.combat.update(deltaSeconds);
    this.abilities.update(deltaSeconds);
    this.status.update(deltaSeconds, camera);
    this.particles.update(deltaSeconds);
    this.marks.update(deltaSeconds);
  }

  public dispose(): void {
    this.orders.dispose();
    this.orderMarkers.dispose();
    this.towers.dispose();
    this.territory.dispose();
    this.abilities.dispose();
    this.milestones.dispose();
    this.combat.dispose();
    this.units.dispose();
    this.buildings.dispose();
    this.resources.dispose();
    this.overlays.dispose();
    this.particles.dispose();
    this.marks.dispose();
    this.tracks.dispose();
  }
}
