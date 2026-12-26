import * as THREE from 'three/webgpu';
import { getUnitLook, usual, type UnitLook } from '@/data/looks';
import { getAltitude, getModelRadius, getModelSize, MODELS } from '@/data/models';
import { getMuzzle, MUZZLES } from '@/data/muzzles';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { getProjectileType, isInstantProjectile } from '@/data/projectiles';
import type { Building } from '@/engine/components/Building';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { EventBus } from '@/engine/core/EventBus';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getLocalPlayerId, isSpectatorMode } from '@/store/gameSetupStore';
import { getPilotedId, isPiloting, isSteered, type PilotShot } from '@/store/pilotStore';
import type { SceneLights } from '../SceneLights';
import type { GroundMarks } from './GroundMarks';
import type { Particles } from './Particles';
import type { ParticleType } from './particleLooks';

interface MapPoint {
  x: number;
  y: number;
}

interface MapPosition extends MapPoint {
  /** Height. */
  z: number;
}

interface AttackEvent {
  /** What kind of unit attacks. */
  attackerId?: string;
  attackerEntityId?: number;
  targetId?: number;
  targetUnitType?: string;
  attackerPos?: MapPoint;
  targetPos?: MapPoint;
  /** 0 if a projectile is on its way that will do the damage. */
  damage: number;
  damageType: string;
  attackerIsFlying?: boolean;
  targetIsFlying?: boolean;
  attackerFaction?: string;
  isMiss?: boolean;
  isInstant?: boolean;
}

/** Something that leaves a trail while it flies. */
interface TrailStyle {
  /** Meters between two puffs. */
  spacing: number;
  puffs: { type: ParticleType; scale: number; color?: THREE.Color }[];
  light?: { color: number; intensity: number; distance: number };
}

interface Trail {
  /** From where the simulation lets it start to the end of the weapon. */
  offset: THREE.Vector3;
  /** Where it starts, and how far it has to go. */
  start: THREE.Vector3;
  distance: number;
  /** Which way it goes, until it has come past `last`. */
  ahead?: THREE.Vector3;
  style: TrailStyle;
  last: THREE.Vector3;
}

const UP = new THREE.Vector3(0, 1, 0);
const BULLET_SPEED = 70;
const BULLET_COLOR = new THREE.Color(0xffc070);
const LASER_COLOR = new THREE.Color(0x58a8ff);
const PLASMA_COLOR = new THREE.Color(0x4affa0);
const PSIONIC_COLOR = new THREE.Color(0xb070ff);
const MOVE_COLOR = new THREE.Color(0x30ff90);
const FOCUS_COLOR = new THREE.Color(0xff3010);
const SHOCKWAVE_COLOR = new THREE.Color(0xffa860);
const LIGHT_COLOR = new THREE.Color(0x38f0d8);
const ACID_COLOR = new THREE.Color(0xa8f020);
const SHELL_COLOR = new THREE.Color(0xb8a988);
const FLESH_COLOR = new THREE.Color(0x3a0c14);
const ICHOR_COLOR = new THREE.Color(0x5a1420);

const TRAILS: Record<string, TrailStyle> = {
  shell: {
    spacing: 0.22,
    puffs: [
      { type: 'flash', scale: 0.2 },
      { type: 'trail', scale: 1 },
    ],
  },
  missile: {
    spacing: 0.26,
    puffs: [
      { type: 'fire', scale: 0.25 },
      { type: 'trail', scale: 1.7 },
    ],
    light: { color: 0xff8a40, intensity: 25, distance: 6 },
  },
  plasma: {
    spacing: 0.35,
    puffs: [
      { type: 'flash', scale: 0.5, color: PLASMA_COLOR },
      { type: 'energy', scale: 0.6, color: PLASMA_COLOR },
    ],
    light: { color: 0x4affa0, intensity: 25, distance: 6 },
  },
  acid: {
    spacing: 0.24,
    puffs: [
      { type: 'flash', scale: 0.32, color: ACID_COLOR },
      { type: 'drop', scale: 0.8, color: ACID_COLOR },
    ],
    light: { color: 0xa8f020, intensity: 12, distance: 5 },
  },
  none: { spacing: 0.5, puffs: [{ type: 'debris', scale: 0.8 }] },
};

/** Units whose weapon is a cloud of burning fuel. */
const FLAMETHROWERS = new Set(['scorcher']);

/** What units of a race look like when they shoot, and when they are hit or die. */
type Nature = 'machine' | 'light' | 'flesh';

function getNature(faction: string | undefined): Nature {
  if (faction === 'synthesis') return 'light';
  return faction === 'swarm' ? 'flesh' : 'machine';
}

/** They leave a body behind instead of blowing up. */
function isSoldier(unitType: string | undefined): boolean {
  const { category, isWorker } = UNIT_DEFINITIONS[unitType ?? ''] ?? {};
  return category === 'infantry' || isWorker === true;
}

/** A target that several units shoot at is marked again this often. */
const FOCUS_INTERVAL_SECONDS = 0.6;

/** In meters. */
const CLEAR_VIEW = 1.6;

const _from = new THREE.Vector3();
const _start = new THREE.Vector3();
const _to = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _color = new THREE.Color();
const _point = new THREE.Vector3();

/** Shows shots, hits, explosions and orders. */
export class CombatEffects {
  private readonly trails = new Map<number, Trail>();
  private readonly attackers = new Map<number, Set<number>>();
  private readonly focusMarks = new Map<number, number>();
  /** Which of its two weapons somebody shoots with next: 1 is on the right. */
  private readonly sides = new Map<number, number>();
  private readonly unsubscribe: (() => void)[];
  /** Of whoever is steered, at the last shot. */
  private readonly muzzle = new THREE.Vector3();
  private time = 0;

  constructor(
    eventBus: EventBus,
    private readonly particles: Particles,
    private readonly marks: GroundMarks,
    private readonly lights: SceneLights,
    private readonly getHeightAt: (x: number, y: number) => number,
    private readonly getProjectilePosition: (entityId: number) => MapPosition | null,
    /** The title screen has no units with modes. */
    private readonly world?: IWorldProvider,
    private readonly isWater: (position: THREE.Vector3) => boolean = () => false
  ) {
    this.unsubscribe = [
      eventBus.on<AttackEvent>('combat:attack', (event) => {
        if (!isSteered(event.attackerEntityId)) this.showAttack(event);
      }),
      eventBus.on<PilotShot>('pilot:shot', (shot) => this.showOwnShot(shot)),
      eventBus.on<{
        entityId: number;
        sourceEntityId?: number;
        startPos: MapPosition;
        targetPos: MapPosition;
        trailType?: string;
        faction?: string;
      }>('projectile:spawned', (event) => {
        _from.set(event.startPos.x, event.startPos.z, event.startPos.y);
        _to.set(event.targetPos.x, event.targetPos.z, event.targetPos.y);
        const trailType = event.trailType ?? 'bullet';
        const isOurs = isSteered(event.sourceEntityId);
        // Shown already, but for what takes time to fly there
        if (isOurs && !TRAILS[trailType]) return;
        // The simulation lets them start in the middle of whoever shoots, close to the ground
        const start = _start.copy(_from);
        if (isOurs) _from.copy(this.muzzle);
        else this.leaveWeapon(event.sourceEntityId, event.startPos);
        this.launch(event.entityId, trailType, getNature(event.faction));
        const trail = this.trails.get(event.entityId);
        if (!trail) return;
        trail.offset.subVectors(_from, start);
        trail.start.copy(start);
        trail.distance = start.distanceTo(_to);
        trail.ahead = _direction.subVectors(_to, start).normalize().clone();
        // Right in front of the eyes, all one would see of it is its glow
        if (isOurs) trail.last.addScaledVector(trail.ahead, CLEAR_VIEW);
      }),
      eventBus.on<{
        position: MapPosition;
        damageType: string;
        splashRadius: number;
        faction?: string;
      }>('projectile:impact', ({ position, damageType, splashRadius, faction }) => {
        _point.set(position.x, position.z, position.y);
        const nature = getNature(faction);
        if (nature === 'flesh') this.splash(_point, splashRadius);
        else if (nature === 'light') this.flare(_point, splashRadius);
        else if (splashRadius > 0 || damageType === 'explosive') {
          this.explode(_point, Math.max(0.45, splashRadius * 0.45));
        } else {
          this.showHit(_point);
        }
      }),
      eventBus.on<{
        entityId?: number;
        position?: MapPoint;
        isFlying?: boolean;
        unitType?: string;
      }>('unit:died', ({ entityId, position, isFlying, unitType }) => {
        if (entityId !== undefined) this.forgetTarget(entityId);
        if (!position) return;
        this.aimAt(_point, position, unitType, isFlying);
        const size = unitType ? getModelRadius(unitType) : 0.6;
        // Whoever looked through its eyes would see nothing but the flash
        const isOwn = entityId !== undefined && entityId === getPilotedId();
        const strength = isOwn ? 0.25 : THREE.MathUtils.clamp(size * 0.75, 0.6, 2.4);
        const nature = getNature(unitType && UNIT_DEFINITIONS[unitType]?.faction);
        if (nature === 'flesh') this.burst(_point, strength, !isFlying);
        else if (nature === 'light') this.dissolve(_point, strength, !isFlying);
        else if (isSoldier(unitType)) this.fall(_point);
        else this.explode(_point, strength, !isFlying);
      }),
      eventBus.on<{ entityId: number; buildingType: string; position: MapPoint }>(
        'building:destroyed',
        ({ entityId, buildingType, position }) => {
          this.forgetTarget(entityId);
          this.aimAt(_point, position);
          const { width = 2, faction } = BUILDING_DEFINITIONS[buildingType] ?? {};
          const size = 1.1 + width * 0.42;
          const nature = getNature(faction);
          if (nature === 'flesh') this.burst(_point, size);
          else this.explode(_point, size);
          if (nature === 'light') this.dissolve(_point, size);
        }
      ),
      eventBus.on<{ entityIds: number[]; targetPosition?: MapPoint; playerId?: string }>(
        'command:move',
        ({ entityIds, targetPosition, playerId }) => {
          const isOther = playerId && playerId !== getLocalPlayerId() && !isSpectatorMode();
          if (isOther || entityIds.length === 0 || !targetPosition) return;
          this.marks.addRing(targetPosition.x, targetPosition.y, {
            color: MOVE_COLOR,
            from: 1.5,
            to: 0.5,
            seconds: 0.55,
            isTarget: true,
          });
        }
      ),
      eventBus.on<{ attackerId?: number; targetId?: number }>(
        'unit:stopAttack',
        ({ attackerId, targetId }) => {
          if (attackerId === undefined || targetId === undefined) return;
          this.attackers.get(targetId)?.delete(attackerId);
        }
      ),
    ];
  }

  /** `size` 1 is about as large as a tank. */
  public explode(position: THREE.Vector3, size: number, hasGround = true): void {
    const { particles } = this;
    const root = Math.sqrt(size);
    particles.emit('flash', position, 1, { scale: 2.6 * size });
    particles.emit('fire', position, 14 * root, { scale: size, radius: 0.35 * size });
    particles.emit('smoke', position, 9 * root, { scale: size, radius: 0.5 * size });
    particles.emit('spark', position, 16 * root, { scale: root });
    this.lights.flash(position, 0xffa050, 160 * size, 7 + 5 * size, 0.35 + 0.15 * size);
    if (!hasGround) return;

    particles.emit('debris', position, 9 * root, { scale: root });
    if (!this.isWater(position)) {
      particles.emit('dust', position, 6 * root, { scale: size, direction: UP, spread: 2 });
    }
    this.marks.addScorch(position.x, position.z, 1.3 * size, 14 + 6 * size);
    this.marks.addRing(position.x, position.z, {
      isWave: true,
      color: SHOCKWAVE_COLOR,
      from: 0.3 * size,
      to: 3.2 * size,
      seconds: 0.4,
    });
  }

  /** A soldier's armor gives in. */
  private fall(position: THREE.Vector3): void {
    this.particles.emit('flash', position, 1, { scale: 0.7 });
    this.particles.emit('spark', position, 12, { scale: 0.8 });
    this.particles.emit('trail', position, 5, { scale: 1.6, radius: 0.3 });
    this.particles.emit('dust', position, 3, { scale: 0.7, radius: 0.3 });
  }

  /** A creature comes apart. */
  public burst(position: THREE.Vector3, size: number, hasGround = true): void {
    const { particles } = this;
    const root = Math.sqrt(size);
    particles.emit('debris', position, 14 * root, { scale: root, color: FLESH_COLOR });
    particles.emit('smoke', position, 5 * root, { scale: size * 0.7, color: ICHOR_COLOR });
    particles.emit('drop', position, 16 * root, { scale: root * 1.2, color: ICHOR_COLOR });
    particles.emit('drop', position, 7 * root, { scale: root, color: ACID_COLOR });
    if (!hasGround) return;
    this.marks.addBlood(position.x, position.z, 1.1 * size, 12 + 4 * size);
  }

  /** Acid lands on something. */
  public splash(position: THREE.Vector3, radius: number): void {
    const { particles } = this;
    const size = Math.max(0.5, radius * 0.7);
    particles.emit('flash', position, 1, { scale: 0.9 * size, color: ACID_COLOR });
    particles.emit('drop', position, 6 + 14 * radius, { scale: size, color: ACID_COLOR });
    this.lights.flash(position, ACID_COLOR, 25 * size, 4 + 2 * size, 0.2);
    if (radius <= 0) return;
    particles.emit('steam', position, 5 * size, { scale: size, color: ACID_COLOR, radius });
    this.marks.addScorch(position.x, position.z, radius, 6, ACID_COLOR);
    this.marks.addRing(position.x, position.z, {
      isWave: true,
      color: ACID_COLOR,
      from: 0.2 * radius,
      to: radius,
      seconds: 0.45,
    });
  }

  /** A shot of the Synthesis lands. */
  private flare(position: THREE.Vector3, radius: number): void {
    const size = Math.max(0.6, radius);
    this.particles.emit('flash', position, 1, { scale: size, color: LIGHT_COLOR });
    this.particles.emit('energy', position, 4 + 8 * radius, { scale: size, color: LIGHT_COLOR });
    this.particles.emit('spark', position, 5 * size, { scale: 0.7 * size, color: LIGHT_COLOR });
    this.lights.flash(position, LIGHT_COLOR, 30 * size, 4 + 2 * size, 0.15);
    if (radius <= 0) return;
    this.marks.addScorch(position.x, position.z, radius, 8, LIGHT_COLOR);
  }

  /** A machine of the Synthesis loses the light that holds it together. */
  public dissolve(position: THREE.Vector3, size: number, hasGround = true): void {
    const { particles } = this;
    const root = Math.sqrt(size);
    particles.emit('flash', position, 1, { scale: 2.8 * size, color: LIGHT_COLOR });
    particles.emit('energy', position, 16 * root, {
      scale: size,
      radius: 0.4 * size,
      color: LIGHT_COLOR,
    });
    particles.emit('spark', position, 14 * root, { scale: root, color: LIGHT_COLOR });
    particles.emit('debris', position, 7 * root, { scale: root * 0.9, color: SHELL_COLOR });
    this.lights.flash(position, LIGHT_COLOR, 140 * size, 7 + 4 * size, 0.4);
    if (!hasGround) return;
    this.marks.addRing(position.x, position.z, {
      isWave: true,
      color: LIGHT_COLOR,
      from: 0.3 * size,
      to: 2.8 * size,
      seconds: 0.45,
    });
  }

  private showAttack(event: AttackEvent): void {
    const { attackerPos, targetPos, attackerId = '', attackerEntityId, targetId } = event;
    if (!attackerPos || !targetPos) return;
    this.aimAt(_from, attackerPos, attackerId, event.attackerIsFlying);
    this.aimAt(_to, targetPos, event.targetUnitType, event.targetIsFlying);
    _direction.subVectors(_to, _from).normalize();
    // Shots leave from the muzzle, not from the middle of the unit
    if (!this.leaveWeapon(attackerEntityId, attackerPos, attackerId)) {
      _from.addScaledVector(_direction, getModelRadius(attackerId) * 0.7);
    }

    const { faction, isWorker, projectileType } = UNIT_DEFINITIONS[attackerId] ?? {};
    const nature = getNature(faction ?? event.attackerFaction);
    const isMelee = projectileType === 'instant_melee';
    // A blade that hits nothing leaves no trace
    if (isMelee && event.isMiss) return;
    const isRay = event.damage > 0 || event.isInstant === true;
    if (FLAMETHROWERS.has(attackerId)) {
      const reach = _from.distanceTo(_to);
      // Several of them at once must still look like flames, and not like one white ball
      this.particles.emit('fire', _from, 9, {
        direction: _direction,
        spread: 0.13,
        scale: 0.4 + reach * 0.17,
      });
      this.lights.flash(_from, 0xff7a20, 30, 8, 0.35);
    } else if (nature === 'flesh') {
      const at = isMelee ? _to : _from;
      this.particles.emit('drop', at, isMelee ? 4 : 3, {
        color: isMelee ? ICHOR_COLOR : ACID_COLOR,
        scale: 0.8,
      });
      if (isMelee) this.particles.emit('spark', _to, 3, { scale: 0.5 });
    } else if (nature === 'light') {
      this.showLight(isMelee, isRay);
    } else if (isWorker) {
      this.particles.emit('spark', _to, 5, { scale: 0.7 });
    } else if (this.fireGuns(attackerEntityId, attackerPos)) {
      if (isRay) this.shootInstantly(event.damageType);
    } else {
      this.particles.emit('flash', _from, 1, { scale: 0.7 });
      this.particles.emit('spark', _from, 2, { direction: _direction, spread: 0.3, scale: 0.7 });
      this.lights.flash(_from, 0xffb060, 30, 6, 0.09);
      if (isRay) this.shootInstantly(event.damageType);
    }
    if (attackerEntityId !== undefined && MUZZLES[attackerId]?.isPair) {
      this.sides.set(attackerEntityId, -(this.sides.get(attackerEntityId) ?? 1));
    }
    if (attackerEntityId !== undefined && targetId !== undefined) {
      this.trackFocus(attackerEntityId, targetId, targetPos, _to.y);
    }
  }

  /** What somebody at this screen has just fired, with their own eyes next to the weapon. */
  private showOwnShot(shot: PilotShot): void {
    const { from, to, unitId, damageType, projectileType, isMelee, hasTarget } = shot;
    _from.set(from.x, from.y, from.z);
    _to.set(to.x, to.y, to.z);
    this.muzzle.copy(_from);
    _direction.subVectors(_to, _from).normalize();
    const nature = getNature(UNIT_DEFINITIONS[unitId]?.faction);
    if (isMelee) {
      if (!hasTarget) return;
      if (nature === 'light') {
        this.particles.emit('flash', _to, 1, { scale: 0.3, color: LIGHT_COLOR });
        this.particles.emit('spark', _to, 10, { scale: 0.8, color: LIGHT_COLOR });
        this.lights.flash(_to, LIGHT_COLOR, 25, 5, 0.12);
      } else {
        this.particles.emit('drop', _to, 6, { color: ICHOR_COLOR, scale: 0.8 });
        this.particles.emit('spark', _to, 5, { scale: 0.6 });
      }
      return;
    }
    // Up close even a small flash fills half of the view
    const size = shot.isFromOutside ? 0.7 : nature === 'machine' && !isSoldier(unitId) ? 0.3 : 0.12;
    if (FLAMETHROWERS.has(unitId)) {
      // The fire would hide everything if it began right in front of the eyes
      _from.addScaledVector(_direction, 0.9);
      const reach = _from.distanceTo(_to);
      this.particles.emit('fire', _from, 5, {
        direction: _direction,
        spread: 0.1,
        scale: 0.3 + Math.min(6, reach) * 0.085,
      });
      // Out in front, or it would burn out one's own hull
      this.lights.flash(_ahead.copy(_from).addScaledVector(_direction, 2), 0xff7a20, 16, 8, 0.25);
      return;
    }
    const color =
      nature === 'light'
        ? LIGHT_COLOR
        : nature === 'flesh'
          ? ACID_COLOR
          : new THREE.Color(0xffc070);
    // Light adds up with the glow of one's own nose until nothing else can be seen
    const flash =
      nature === 'light' && !shot.isFromOutside ? _color.set(color).multiplyScalar(0.3) : color;
    this.particles.emit('flash', _from, 1, { scale: size, color: flash });
    if (nature === 'machine') {
      if (!shot.isFromOutside && isSoldier(unitId)) this.eject();
      this.particles.emit('spark', _from, 3, { direction: _direction, spread: 0.3, scale: size });
    }
    // Right at the muzzle it would burn out one's own hull, and whoever holds the weapon
    this.lights.flash(
      _ahead.copy(_from).addScaledVector(_direction, 1.6),
      color,
      nature === 'light' ? 6 : 14,
      9,
      0.09
    );
    if (isInstantProjectile(projectileType)) {
      this.shootInstantly(nature === 'light' ? 'psionic' : damageType);
      if (hasTarget && shot.isFlesh) this.bleed(_to);
      return;
    }
    const trailType = getProjectileType(projectileType)?.trailType ?? 'bullet';
    // The others are on their way as soon as the simulation has fired them
    if (TRAILS[trailType]) return;
    this.launch(-1, trailType, nature, !shot.isFromOutside);
    if (hasTarget) this.showHit(_to);
    if (hasTarget && shot.isFlesh) this.bleed(_to);
  }

  /** Out of the wound, back to where the shot came from. */
  private bleed(position: THREE.Vector3): void {
    const direction = _ahead.copy(_direction).multiplyScalar(-0.7).addScaledVector(UP, 0.5);
    this.particles.emit('drop', position, 5, {
      direction,
      spread: 0.55,
      scale: 0.75,
      color: ICHOR_COLOR,
    });
    this.particles.emit('trail', position, 2, { scale: 1.1, color: ICHOR_COLOR });
  }

  /** An empty cartridge flies out to the right, and a little smoke hangs at the barrel. */
  private eject(): void {
    const right = _ahead.crossVectors(_direction, UP).normalize();
    _point.copy(_from).addScaledVector(_direction, -0.42).addScaledVector(right, 0.03);
    this.particles.emit('casing', _point, 1, {
      direction: right.addScaledVector(UP, 0.75).addScaledVector(_direction, -0.15),
      spread: 0.16,
    });
    this.particles.emit('trail', _from, 1, { direction: UP, spread: 0.4, scale: 0.35 });
  }

  /**
   * Moves the start of a shot to the end of the weapon. `_to` has to be known. Tells whether
   * there is a weapon to see.
   */
  private leaveWeapon(
    entityId: number | undefined,
    { x, y }: MapPoint,
    modelId?: string,
    side = this.sides.get(entityId ?? -1) ?? 1
  ): boolean {
    const entity = entityId === undefined ? undefined : this.world?.getEntity(entityId);
    const unit = entity?.get<Unit>('Unit');
    const id = entity?.get<Building>('Building')?.buildingId ?? modelId;
    const look: UnitLook | null = unit ? getUnitLook(unit) : id ? usual(id) : null;
    if (!look) return false;
    const gun = Math.atan2(y - _to.z, _to.x - x);
    // Buildings only ever turn their turrets
    const hull = unit ? (entity?.get<Transform>('Transform')?.rotation ?? gun) : gun;
    const muzzle = getMuzzle(look, hull, gun, side);
    if (!muzzle) return false;
    const isFlying = unit?.isFlying ?? MODELS[look.modelId].altitude !== undefined;
    const lift = isFlying ? getAltitude(look.modelId) : (MODELS[look.modelId].hover ?? 0);
    // Whoever is closer than the end of the barrel is hit from the middle after all
    const reach = Math.hypot(muzzle.x, muzzle.z);
    const share = Math.min(1, (Math.hypot(_to.x - x, _to.z - y) * 0.7) / Math.max(0.01, reach));
    const ground = this.getHeightAt(x, y);
    _from.set(x + muzzle.x * share, ground + lift + muzzle.y, y + muzzle.z * share);
    _direction.subVectors(_to, _from).normalize();
    return true;
  }

  /** Big guns that fire together. Tells whether there are any. */
  private fireGuns(entityId: number | undefined, at: MapPoint): boolean {
    const unit =
      entityId === undefined ? undefined : this.world?.getEntity(entityId)?.get<Unit>('Unit');
    if (!unit || !MUZZLES[getUnitLook(unit).modelId]?.isSalvo) return false;
    for (const side of [-1, 1]) {
      this.leaveWeapon(entityId, at, undefined, side);
      this.particles.emit('flash', _from, 2, { scale: 1.9 });
      this.particles.emit('fire', _from, 6, { direction: _direction, spread: 0.2, scale: 0.7 });
      this.particles.emit('trail', _from, 5, { direction: _direction, spread: 0.4, scale: 1.6 });
      this.particles.emit('spark', _from, 6, { direction: _direction, spread: 0.3 });
    }
    this.lights.flash(_from, 0xffb060, 160, 12, 0.16);
    return true;
  }

  /** Weapons of the Synthesis: blades that flash where they strike, and rays. */
  private showLight(isMelee: boolean, isInstant: boolean): void {
    const at = isMelee ? _to : _from;
    this.particles.emit('flash', at, 1, { scale: 0.8, color: LIGHT_COLOR });
    this.particles.emit('spark', at, isMelee ? 7 : 2, { scale: 0.7, color: LIGHT_COLOR });
    this.lights.flash(at, LIGHT_COLOR, 25, 5, 0.12);
    if (isInstant && !isMelee) this.shootInstantly('psionic');
  }

  /** For weapons that hit without a projectile. */
  private shootInstantly(damageType: string): void {
    if (damageType === 'psionic') {
      this.particles.emitBeam(_from, _to, 0.4, PSIONIC_COLOR);
      this.lights.flash(_to, PSIONIC_COLOR, 60, 7, 0.2);
    } else {
      this.particles.emitTracer(_from, _to, BULLET_SPEED, BULLET_COLOR);
    }
    this.showHit(_to);
  }

  private launch(entityId: number, trailType: string, nature: Nature, isClose = false): void {
    if (trailType === 'laser') {
      const color = nature === 'light' ? LIGHT_COLOR : LASER_COLOR;
      // Along the line of sight, all of a beam is in the same place
      this.particles.emitBeam(_from, _to, isClose ? 0.15 : 0.34, color);
      if (!isClose) this.lights.flash(_from, color, 45, 7, 0.15);
      return;
    }
    const style = TRAILS[trailType];
    if (style) {
      this.trails.set(entityId, {
        style,
        last: _from.clone(),
        offset: new THREE.Vector3(),
        start: _from.clone(),
        distance: 0,
      });
    } else {
      this.particles.emitTracer(_from, _to, BULLET_SPEED, BULLET_COLOR);
    }
  }

  private showHit(position: THREE.Vector3): void {
    this.particles.emit('flash', position, 1, { scale: 0.45 });
    this.particles.emit('spark', position, 5, { direction: UP, spread: 0.9, scale: 0.75 });
    const kicked = this.isWater(position) ? 'spray' : 'dust';
    this.particles.emit(kicked, position, kicked === 'spray' ? 5 : 1, { scale: 0.5 });
  }

  /** Where a unit is hit: the middle of its body. */
  private aimAt(result: THREE.Vector3, at: MapPoint, unitType?: string, isFlying = false): void {
    const height = unitType ? getModelSize(unitType).height * 0.55 : 0.8;
    const altitude = isFlying && unitType ? getAltitude(unitType) : 0;
    result.set(at.x, this.getHeightAt(at.x, at.y) + altitude + height, at.y);
  }

  private trackFocus(attackerId: number, targetId: number, at: MapPoint, height: number): void {
    let attackers = this.attackers.get(targetId);
    if (!attackers) {
      attackers = new Set();
      this.attackers.set(targetId, attackers);
    }
    attackers.add(attackerId);
    const isDue = this.time - (this.focusMarks.get(targetId) ?? -Infinity) > FOCUS_INTERVAL_SECONDS;
    if (attackers.size < 2 || !isDue || isPiloting()) return;
    this.focusMarks.set(targetId, this.time);
    const altitude = height - this.getHeightAt(at.x, at.y);
    this.marks.addRing(
      at.x,
      at.y,
      { color: FOCUS_COLOR, from: 1.35, to: 1.1, seconds: 0.7 },
      altitude > 2.5 ? altitude : 0
    );
  }

  private forgetTarget(targetId: number): void {
    this.attackers.delete(targetId);
    this.focusMarks.delete(targetId);
    this.sides.delete(targetId);
  }

  public update(deltaSeconds: number): void {
    this.time += deltaSeconds;
    for (const [entityId, trail] of this.trails) {
      const position = this.getProjectilePosition(entityId);
      if (!position) {
        this.trails.delete(entityId);
        continue;
      }
      const { style, last, offset, start, distance } = trail;
      _to.set(position.x, position.z, position.y);
      // Straight from the weapon to the target, instead of close to the ground all the way
      const left = distance > 0 ? Math.max(0, 1 - _to.distanceTo(start) / distance) : 0;
      _to.addScaledVector(offset, left);
      if (trail.ahead) {
        if (_direction.subVectors(_to, last).dot(trail.ahead) < 0) continue;
        trail.ahead = undefined;
      }
      const travelled = last.distanceTo(_to);
      if (travelled < style.spacing) continue;
      _direction.subVectors(_to, last).normalize();
      // Evenly spaced, no matter how fast frames are drawn
      for (let i = 1; i <= Math.floor(travelled / style.spacing); i++) {
        last.addScaledVector(_direction, style.spacing);
        for (const { type, scale, color } of style.puffs) {
          this.particles.emit(type, last, 1, { scale, color, direction: _direction, spread: 1 });
        }
      }
      if (style.light) {
        const { color, intensity, distance } = style.light;
        this.lights.flash(last, color, intensity, distance, 0.08);
      }
    }
  }

  public dispose(): void {
    for (const stop of this.unsubscribe) stop();
    this.trails.clear();
    this.attackers.clear();
    this.focusMarks.clear();
    this.sides.clear();
  }
}
