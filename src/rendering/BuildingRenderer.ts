import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getFaction } from '@/data/factions';
import { FLYING_BUILDING_HEIGHT, getModelSize, MODELS } from '@/data/models';
import { RENDER_ORDER } from '@/data/rendering.config';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { ConstructionStyle } from '@/engine/definitions/types';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { EventBus } from '@/engine/core/EventBus';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { isCovered } from '@/engine/systems/TerritorySystem';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import type { WallRenderState } from '@/engine/workers/types';
import { getLocalPlayerId, getPlayerColor } from '@/store/gameSetupStore';
import type { Particles } from './effects/Particles';
import type { EntityOverlays } from './EntityOverlays';
import { BUILDING_HEADING, FACING, getFacing } from './buildingFacing';
import { FrustumCuller } from './FrustumCuller';
import { isHovered } from './hover';
import { MachinePlayer } from './models/machine';
import { ModelBatches } from './models/ModelBatch';
import { LodSelector } from './models/LodSelector';
import { getBoxLevel, getModelLevel } from './models/ModelLibrary';
import {
  CONSTRUCTION_COLOR,
  dim,
  getHealthColor,
  getRingColor,
  HOLOGRAM_COLOR,
  PROGRESS_COLOR,
  SHIELD_COLOR,
} from './overlayColors';
import type { Terrain } from './Terrain';

/** How much of a lowered building disappears into the ground. */
const LOWERED_SHARE = 0.85;

/** Buildings smoke below the first share of their health and burn below the second. */
const SMOKING_SHARE = 0.66;
const BURNING_SHARE = 0.4;

/** Of the energy that closes a gate, up to the beam on top. */
const GATE_HEIGHT = 2.35;
/** Parts of a wall stand one meter apart. */
const WALL_LENGTH = 1.03;
/** The bar that shows how long it is going to stand. */
/** Of the plates around a reinforced wall. */
const STEEL_COLOR = new THREE.Color(0x232a33);
const CREW_COLOR = new THREE.Color(0xdff2ff);
const TIME_COLOR = new THREE.Color(0xffc23a);
const BAR_GAP = 0.5;
const SECOND_BAR_GAP = 0.28;
const SHIELD_BAR_GAP = 0.17;
/** Without power, little is left of the owner's color. */
const UNPOWERED_TEAM_AMOUNT = 0.15;
/** Living buildings are this large when they start to grow. */
const SPROUT_SIZE = 0.25;
const LIGHT_COLOR = new THREE.Color(0x38f0d8);
const ACID_COLOR = new THREE.Color(0xa8f020);
const FLESH_COLOR = new THREE.Color(0x3a0c14);
/** Dimmer than other holograms: it must not outshine what is really there. */
const PLAN_COLOR = HOLOGRAM_COLOR.clone().multiplyScalar(0.55);

const HOLOGRAM_FROM_GROUND = -1000;
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _point = new THREE.Vector3();
const _light = new THREE.Color();
const _inwards = new THREE.Vector3();

const randomBetween = (min: number, max: number): number => min + Math.random() * (max - min);

/** A building as it is drawn this frame. */
interface Site {
  id: number;
  building: Building;
  x: number;
  y: number;
  ground: number;
  /** Height of its base: in the air while it flies, below ground while it is lowered. */
  base: number;
  modelHeight: number;
  facing: THREE.Quaternion;
  color: THREE.Color;
  style: ConstructionStyle;
  hasPower: boolean;
  isOwn: boolean;
  isWall: boolean;
}

/** Draws all buildings, from their first plans until they burn. */
export class BuildingRenderer {
  private readonly batches: ModelBatches;
  private readonly culler = new FrustumCuller();
  private readonly lods = new LodSelector();
  private readonly colors = new Map<string, THREE.Color>();
  /** Of buildings that shoot. */
  private readonly turrets = new Map<number, MachinePlayer>();
  private readonly unsubscribe: () => void;
  private deltaSeconds = 0;
  private time = 0;

  constructor(
    scene: THREE.Scene,
    private readonly world: IWorldProvider,
    private readonly terrain: Terrain,
    private readonly overlays: EntityOverlays,
    private readonly particles: Particles,
    eventBus: EventBus
  ) {
    this.batches = new ModelBatches(scene, RENDER_ORDER.UNIT);
    this.unsubscribe = eventBus.on<{
      attackerEntityId?: number;
      attackerPos?: { x: number; y: number };
      targetPos?: { x: number; y: number };
    }>('combat:attack', ({ attackerEntityId, attackerPos, targetPos }) => {
      if (attackerEntityId === undefined || !attackerPos || !targetPos) return;
      const [dx, dy] = [targetPos.x - attackerPos.x, targetPos.y - attackerPos.y];
      this.turrets.get(attackerEntityId)?.shootAt(Math.atan2(-dy, dx));
    });
  }

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    this.deltaSeconds = deltaSeconds;
    this.time += deltaSeconds;
    this.culler.update(camera);
    this.batches.begin();
    for (const entity of this.world.getEntitiesWith('Transform', 'Building')) {
      const transform = entity.get<Transform>('Transform');
      const building = entity.get<Building>('Building');
      if (!transform || !building) continue;
      const { x, y } = transform;
      const ground = this.terrain.getHeightAt(x, y);
      if (!this.culler.isVisible(building.buildingId, x, ground, y)) continue;

      const selectable = entity.get<Selectable>('Selectable');
      const ownerId = selectable?.playerId ?? 'unknown';
      const modelHeight = getModelSize(building.buildingId).height;
      const lift =
        building.state === 'flying' ? 1 : isInMotion(building) ? building.liftProgress : 0;
      const sunk = building.isLowered ? modelHeight * LOWERED_SHARE : 0;
      const site: Site = {
        id: entity.id,
        building,
        x,
        y,
        ground,
        base: ground + lift * FLYING_BUILDING_HEIGHT - sunk,
        modelHeight,
        facing: getFacing(building.buildingId, transform.rotation),
        color: this.getColor(ownerId),
        style: getStyle(building.buildingId),
        hasPower: hasPower(building.buildingId, x, y, ownerId),
        isOwn: ownerId === getLocalPlayerId(),
        isWall: entity.has('Wall'),
      };
      const health = entity.get<Health>('Health');
      const share = health ? health.current / health.max : 1;
      const shield = health?.maxShield ? health.shield / health.maxShield : null;
      const wall = entity.get<WallRenderState>('Wall');

      this.drawModel(site, share, camera);
      if (isFinished(building)) {
        if (wall) this.drawWallExtras(site, wall);
        if ((building as unknown as { hasBonusSupply: boolean }).hasBonusSupply) {
          this.addPart('supply_cache', this.place(site, 0.55, modelHeight), site.color);
        }
        if (lift > 0) this.emitThrust(site);
        if (share < SMOKING_SHARE && !wall) this.emitFire(site, share);
        if (building.productionQueue.length > 0) this.emitProduction(site);
      } else if (building.state === 'constructing' && !wall) {
        this.emitWork(site);
      }
      const { timeLeft } = building as unknown as { timeLeft: number | null };
      if (timeLeft !== null) {
        const top = site.base + modelHeight + BAR_GAP + SECOND_BAR_GAP;
        this.overlays.addBar(x, top, y, building.width, timeLeft, TIME_COLOR);
      }
      this.drawOverlays(site, share, shield, selectable?.isSelected ?? false, ownerId);
    }
    this.batches.end();
  }

  private getColor(ownerId: string): THREE.Color {
    let color = this.colors.get(ownerId);
    if (!color) {
      color = new THREE.Color(getPlayerColor(ownerId));
      this.colors.set(ownerId, color);
    }
    return color;
  }

  private place(site: Site, scale = 1, raise = 0): THREE.Matrix4 {
    _position.set(site.x, site.base + raise, site.y);
    _scale.setScalar(scale);
    if (site.isWall) {
      // Without gaps between one part and the next
      const { length, width } = getModelSize(site.building.buildingId);
      _scale.set((scale * WALL_LENGTH) / length, scale, (scale * WALL_LENGTH) / width);
    }
    return _matrix.compose(_position, site.facing, _scale);
  }

  private drawModel(site: Site, healthShare: number, camera: THREE.Camera): void {
    const { building, color, ground, modelHeight } = site;
    const { buildingId, state, buildProgress } = building;
    const detail = this.lods.select(camera, site.id, buildingId, site.x, site.base, site.y);
    const key = `${buildingId}/${detail}`;
    const level = getModelLevel(buildingId, detail);
    const matrix = this.place(site);

    if (state === 'waiting_for_worker') {
      // Where somebody is going to build is for them to know
      if (!site.isOwn) return;
      this.batches.add(key, level, matrix, {
        color: PLAN_COLOR,
        ghostFrom: HOLOGRAM_FROM_GROUND,
      });
      return;
    }
    if (isFinished(building)) {
      this.batches.add(key, level, matrix, {
        color,
        teamAmount: site.hasPower ? 1 : UNPOWERED_TEAM_AMOUNT,
        damage: THREE.MathUtils.clamp((SMOKING_SHARE - healthShare) * 1.3, 0, 0.85),
        player: this.getTurret(site),
        id: site.id,
      });
      return;
    }
    if (site.style === 'morph') {
      const size = THREE.MathUtils.lerp(SPROUT_SIZE, 1, buildProgress);
      this.batches.add(key, level, this.place(site, size), { color });
      return;
    }
    if (site.style === 'warp') {
      // It is all there from the beginning, but made of light, and turns solid from below
      const front = ground + Math.max(0.02, buildProgress ** 1.4) * modelHeight;
      const beat = 0.75 + 0.35 * Math.sin(this.time * 5 + site.id);
      _light.copy(LIGHT_COLOR).multiplyScalar(beat * (1.4 - buildProgress * 0.6));
      this.batches.add(key, level, matrix, { color, builtUpTo: front, teamAmount: 2 });
      this.batches.add(key, level, matrix, { color: _light, ghostFrom: front });
      return;
    }
    // What is still missing is a scaffold
    const front = ground + Math.max(0.05, buildProgress) * modelHeight;
    this.batches.add(key, level, matrix, { color, builtUpTo: front });
    this.batches.add(key, level, matrix, { color, ghostFrom: front, isScaffold: true });
  }

  private getTurret({ id, building }: Site): MachinePlayer | undefined {
    const turret = MODELS[building.buildingId]?.machine?.turret;
    if (!turret) return undefined;
    let player = this.turrets.get(id);
    if (!player) {
      player = new MachinePlayer(turret.facesBack ? Math.PI : 0);
      this.turrets.set(id, player);
    }
    player.update(this.deltaSeconds, BUILDING_HEADING, 0);
    return player;
  }

  private drawWallExtras(site: Site, wall: WallRenderState): void {
    const { color } = site;
    if (wall.isGate) {
      const lowered = wall.gateOpenProgress * GATE_HEIGHT;
      _position.set(site.x, site.base - lowered, site.y);
      _matrix.compose(_position, FACING, _scale.set(0.82, GATE_HEIGHT, 0.82));
      this.batches.add('barrier', getBoxLevel(), _matrix, {
        color: HOLOGRAM_COLOR,
        ghostFrom: site.ground,
      });
    }
    if (wall.upgradeInProgress !== null) {
      const top = site.base + site.modelHeight;
      if (this.isDue(6)) {
        const point = this.getPointOn(site, 1.1, site.base + Math.random() * site.modelHeight);
        this.particles.emit('flash', point, 1, { scale: 0.3 });
        this.particles.emit('spark', point, 6, { scale: 0.6 });
      }
      if (site.isOwn) {
        const height = top + BAR_GAP + SECOND_BAR_GAP;
        this.overlays.addBar(site.x, height, site.y, 0.85, wall.upgradeProgress, PROGRESS_COLOR);
      }
    }
    switch (wall.appliedUpgrade) {
      case 'reinforced':
        // A second, darker wall around the lower part of the first
        _position.set(site.x, site.base, site.y);
        _matrix.compose(_position, FACING, _scale.set(1.34, 0.7, 1.34));
        this.addPart('wall_segment', _matrix, STEEL_COLOR);
        break;
      case 'shielded':
        _position.set(site.x, site.base, site.y);
        _matrix.compose(_position, FACING, _scale.set(1.2, site.modelHeight + 0.25, 1.2));
        this.batches.add('barrier', getBoxLevel(), _matrix, {
          color: HOLOGRAM_COLOR,
          ghostFrom: site.ground,
        });
        break;
      case 'weapon':
        this.addPart('defense_turret', this.place(site, 0.36, site.modelHeight), color);
        break;
      case 'repair_drone':
        this.addPart('overseer', this.place(site, 0.4, site.modelHeight + 0.6), color);
        break;
    }
  }

  private addPart(modelId: string, matrix: THREE.Matrix4, color: THREE.Color): void {
    this.batches.add(`${modelId}/1`, getModelLevel(modelId, 1), matrix, { color });
  }

  /** Whether something that happens this often on average happens in this frame. */
  private isDue(perSecond: number): boolean {
    return Math.random() < perSecond * this.deltaSeconds;
  }

  private getPointOn({ building, x, y }: Site, reach: number, height: number): THREE.Vector3 {
    return _point.set(
      x + randomBetween(-0.5, 0.5) * building.width * reach,
      height,
      y + randomBetween(-0.5, 0.5) * building.height * reach
    );
  }

  /** Welding sparks where the building grows, dust at its foot. */
  private emitWork(site: Site): void {
    const { building, ground, modelHeight, style } = site;
    const front = ground + building.buildProgress * modelHeight;
    if (style === 'warp') {
      this.emitWarp(site);
      return;
    }
    if (style === 'morph') {
      if (!this.isDue(6)) return;
      const point = this.getPointOn(site, 0.6, ground + 0.3);
      this.particles.emit('drop', point, 3, { color: ACID_COLOR, scale: 0.8 });
      this.particles.emit('debris', point, 1, { color: FLESH_COLOR, scale: 0.4 });
      return;
    }
    if (this.isDue(7)) {
      const point = this.getPointOn(site, 0.85, front);
      this.particles.emit('flash', point, 1, { scale: 0.35 });
      this.particles.emit('spark', point, 6, { scale: 0.6 });
    }
    if (this.isDue(4)) {
      this.particles.emit('dust', this.getPointOn(site, 1.15, ground + 0.1), 1, {
        direction: UP,
        spread: 1.5,
      });
    }
  }

  /** Light streams together from a circle on the ground. */
  private emitWarp({ building, x, y, ground, modelHeight }: Site): void {
    const radius = Math.max(building.width, building.height) * 0.72;
    const beat = 1 + 0.04 * Math.sin(this.time * 4);
    this.overlays.addRing(x, ground + 0.1, y, radius * beat, LIGHT_COLOR);
    this.overlays.addRing(x, ground + 0.1, y, radius * 0.55 * (2 - beat), LIGHT_COLOR);
    if (this.isDue(26)) {
      const angle = Math.random() * Math.PI * 2;
      _point.set(x + Math.cos(angle) * radius, ground + 0.15, y + Math.sin(angle) * radius);
      _inwards.set(-Math.cos(angle) * 0.6, 1, -Math.sin(angle) * 0.6).normalize();
      this.particles.emit('energy', _point, 1, {
        color: LIGHT_COLOR,
        direction: _inwards,
        spread: 0.1,
        scale: 0.8,
      });
    }
    if (this.isDue(9)) {
      const angle = Math.random() * Math.PI * 2;
      _point.set(
        x + Math.cos(angle) * radius,
        ground + modelHeight * randomBetween(0.6, 1.3),
        y + Math.sin(angle) * radius
      );
      _inwards.set(x, ground + building.buildProgress * modelHeight, y);
      this.particles.emitBeam(_point, _inwards, 0.12, LIGHT_COLOR);
    }
  }

  /** Something is going on inside. */
  private emitProduction(site: Site): void {
    const { building, base, modelHeight, style } = site;
    const area = Math.sqrt(building.width * building.height);
    if (!this.isDue(area * 0.9)) return;
    const roof = this.getPointOn(site, 0.45, base + modelHeight * 0.85);
    if (style === 'warp') {
      this.particles.emit('energy', roof, 1, { color: LIGHT_COLOR, scale: 0.7, direction: UP });
    } else if (style === 'morph') {
      this.particles.emit('drop', roof, 1, { color: ACID_COLOR, scale: 0.6 });
    } else {
      this.particles.emit('steam', roof, 1, { direction: UP, spread: 0.35, scale: 0.9 });
    }
  }

  private emitFire(site: Site, healthShare: number): void {
    const roof = site.base + site.modelHeight * 0.75;
    const area = Math.sqrt(site.building.width * site.building.height);
    const severity = 1 - healthShare / SMOKING_SHARE;
    if (site.style === 'morph') {
      // It bleeds instead of burning
      if (this.isDue(area * 5 * severity)) {
        const wound = this.getPointOn(site, 0.7, roof);
        this.particles.emit('drop', wound, 3, { color: ACID_COLOR });
      }
      return;
    }
    if (this.isDue(area * (1.5 + severity * 3))) {
      this.particles.emit('smoke', this.getPointOn(site, 0.6, roof), 1, { scale: 1.1 });
    }
    if (healthShare < BURNING_SHARE && this.isDue(area * 7 * severity)) {
      const point = this.getPointOn(site, 0.6, roof);
      this.particles.emit('fire', point, 1, { direction: UP, spread: 0.4, scale: 0.9 });
      if (Math.random() < 0.15) this.particles.emit('spark', point, 1, { scale: 0.5 });
    }
  }

  private emitThrust(site: Site): void {
    const { building, base, x, y } = site;
    for (const side of [-0.35, 0.35]) {
      for (const end of [-0.35, 0.35]) {
        if (!this.isDue(45)) continue;
        _point.set(x + side * building.width, base, y + end * building.height);
        this.particles.emit('fire', _point, 1, { direction: DOWN, spread: 0.12, scale: 0.8 });
      }
    }
    if (base - site.ground < FLYING_BUILDING_HEIGHT * 0.6 && this.isDue(25)) {
      this.particles.emit('dust', this.getPointOn(site, 1.2, site.ground), 1, { scale: 1.6 });
    }
  }

  private drawOverlays(
    site: Site,
    healthShare: number,
    shieldShare: number | null,
    isSelected: boolean,
    ownerId: string
  ): void {
    const { building, x, y, base, modelHeight } = site;
    const longerSide = Math.max(building.width, building.height);
    const isPointedAt = isHovered(site.id);
    if (isSelected || isPointedAt) {
      const color = getRingColor(ownerId);
      this.overlays.addRing(x, base + 0.12, y, longerSide * 0.72, isSelected ? color : dim(color));
    }
    const width = Math.min(longerSide, 5);
    const top = base + modelHeight + BAR_GAP;
    const isDone = isFinished(building);
    const isHurt = healthShare < 1 || (shieldShare ?? 1) < 1;
    if (isDone && (isHurt || isSelected || isPointedAt)) {
      this.overlays.addBar(x, top, y, width, healthShare, getHealthColor(healthShare));
      if (shieldShare !== null) {
        this.overlays.addBar(x, top + SHIELD_BAR_GAP, y, width, shieldShare, SHIELD_COLOR);
      }
    }
    const { passengerCount, bunkerCapacity } = building as unknown as {
      passengerCount: number;
      bunkerCapacity: number;
    };
    if (passengerCount > 0) {
      const share = passengerCount / Math.max(bunkerCapacity, passengerCount);
      this.overlays.addBar(x, top + SECOND_BAR_GAP, y, width, share, CREW_COLOR);
    }
    if (ownerId !== getLocalPlayerId()) return;
    if (!isDone) {
      this.overlays.addBar(x, top, y, width, building.buildProgress, CONSTRUCTION_COLOR);
    } else if (building.productionQueue.length > 0) {
      const { progress } = building.productionQueue[0];
      this.overlays.addBar(
        x,
        top + SECOND_BAR_GAP + (shieldShare === null ? 0 : SHIELD_BAR_GAP),
        y,
        width,
        progress,
        PROGRESS_COLOR
      );
    }
  }

  public dispose(): void {
    this.unsubscribe();
    this.batches.dispose();
  }
}

function getStyle(buildingId: string): ConstructionStyle {
  const faction = BUILDING_DEFINITIONS[buildingId]?.faction;
  return faction ? getFaction(faction).construction : 'manual';
}

function hasPower(buildingId: string, x: number, y: number, ownerId: string): boolean {
  if (BUILDING_DEFINITIONS[buildingId]?.needsTerritory !== 'power') return true;
  const areas = RenderStateWorldAdapter.getInstance().getTerritory();
  return isCovered(areas, 'power', x, y, ownerId);
}

function isInMotion({ state }: Building): boolean {
  return state === 'lifting' || state === 'landing';
}

function isFinished({ state }: Building): boolean {
  return state !== 'constructing' && state !== 'waiting_for_worker' && state !== 'paused';
}
