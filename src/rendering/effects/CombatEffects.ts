import * as THREE from 'three/webgpu';
import { getAltitude, getModelRadius, getModelSize } from '@/data/models';
import type { EventBus } from '@/engine/core/EventBus';
import { getLocalPlayerId, isSpectatorMode } from '@/store/gameSetupStore';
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
}

/** Something that leaves a trail while it flies. */
interface TrailStyle {
  /** Meters between two puffs. */
  spacing: number;
  puffs: { type: ParticleType; scale: number; color?: THREE.Color }[];
  light?: { color: number; intensity: number; distance: number };
}

interface Trail {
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
  none: { spacing: 0.5, puffs: [{ type: 'debris', scale: 0.8 }] },
};

const LARGE_BUILDINGS = new Set(['headquarters', 'orbital_station', 'bastion', 'forge', 'hangar']);
/** Units whose weapon is a cloud of burning fuel. */
const FLAMETHROWERS = new Set(['scorcher']);
const TOOLS = new Set(['fabricator']);
/** They leave a body behind instead of blowing up. */
const SOLDIERS = new Set(['fabricator', 'trooper', 'breacher', 'vanguard', 'operative']);

/** A target that several units shoot at is marked again this often. */
const FOCUS_INTERVAL_SECONDS = 0.6;

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _point = new THREE.Vector3();

/** Shows shots, hits, explosions and orders. */
export class CombatEffects {
  private readonly trails = new Map<number, Trail>();
  private readonly attackers = new Map<number, Set<number>>();
  private readonly focusMarks = new Map<number, number>();
  private readonly unsubscribe: (() => void)[];
  private time = 0;

  constructor(
    eventBus: EventBus,
    private readonly particles: Particles,
    private readonly marks: GroundMarks,
    private readonly lights: SceneLights,
    private readonly getHeightAt: (x: number, y: number) => number,
    private readonly getProjectilePosition: (entityId: number) => MapPosition | null
  ) {
    this.unsubscribe = [
      eventBus.on<AttackEvent>('combat:attack', (event) => this.showAttack(event)),
      eventBus.on<{
        entityId: number;
        startPos: MapPosition;
        targetPos: MapPosition;
        trailType?: string;
      }>('projectile:spawned', (event) => {
        _from.set(event.startPos.x, event.startPos.z, event.startPos.y);
        _to.set(event.targetPos.x, event.targetPos.z, event.targetPos.y);
        this.launch(event.entityId, event.trailType ?? 'bullet');
      }),
      eventBus.on<{ position: MapPosition; damageType: string; splashRadius: number }>(
        'projectile:impact',
        ({ position, damageType, splashRadius }) => {
          _point.set(position.x, position.z, position.y);
          if (splashRadius > 0 || damageType === 'explosive') {
            this.explode(_point, Math.max(0.45, splashRadius * 0.45));
          } else {
            this.showHit(_point);
          }
        }
      ),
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
        if (unitType && SOLDIERS.has(unitType)) this.fall(_point);
        else this.explode(_point, THREE.MathUtils.clamp(size * 0.75, 0.6, 2.4), !isFlying);
      }),
      eventBus.on<{ entityId: number; buildingType: string; position: MapPoint }>(
        'building:destroyed',
        ({ entityId, buildingType, position }) => {
          this.forgetTarget(entityId);
          this.aimAt(_point, position);
          this.explode(_point, LARGE_BUILDINGS.has(buildingType) ? 3.2 : 1.9);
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
    particles.emit('dust', position, 6 * root, { scale: size, direction: UP, spread: 2 });
    this.marks.addScorch(position.x, position.z, 1.3 * size, 14 + 6 * size);
    this.marks.addRing(position.x, position.z, {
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

  private showAttack(event: AttackEvent): void {
    const { attackerPos, targetPos, attackerId = '', attackerEntityId, targetId } = event;
    if (!attackerPos || !targetPos) return;
    this.aimAt(_from, attackerPos, attackerId, event.attackerIsFlying);
    this.aimAt(_to, targetPos, event.targetUnitType, event.targetIsFlying);
    _direction.subVectors(_to, _from).normalize();
    // Shots leave from the muzzle, not from the middle of the unit
    _from.addScaledVector(_direction, getModelRadius(attackerId) * 0.7);

    if (FLAMETHROWERS.has(attackerId)) {
      const reach = _from.distanceTo(_to);
      this.particles.emit('fire', _from, 16, {
        direction: _direction,
        spread: 0.16,
        scale: 0.55 + reach * 0.32,
      });
      this.lights.flash(_from, 0xff7a20, 60, 8, 0.4);
    } else if (TOOLS.has(attackerId)) {
      this.particles.emit('spark', _to, 5, { scale: 0.7 });
    } else {
      this.particles.emit('flash', _from, 1, { scale: 0.7 });
      this.particles.emit('spark', _from, 2, { direction: _direction, spread: 0.3, scale: 0.7 });
      this.lights.flash(_from, 0xffb060, 30, 6, 0.09);
      if (event.damage > 0) this.shootInstantly(event.damageType);
    }
    if (attackerEntityId !== undefined && targetId !== undefined) {
      this.trackFocus(attackerEntityId, targetId, targetPos, _to.y);
    }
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

  private launch(entityId: number, trailType: string): void {
    if (trailType === 'laser') {
      this.particles.emitBeam(_from, _to, 0.34, LASER_COLOR);
      this.lights.flash(_from, LASER_COLOR, 45, 7, 0.15);
      return;
    }
    const style = TRAILS[trailType];
    if (style) {
      this.trails.set(entityId, { style, last: _from.clone() });
    } else {
      this.particles.emitTracer(_from, _to, BULLET_SPEED, BULLET_COLOR);
    }
  }

  private showHit(position: THREE.Vector3): void {
    this.particles.emit('flash', position, 1, { scale: 0.45 });
    this.particles.emit('spark', position, 5, { direction: UP, spread: 0.9, scale: 0.75 });
    this.particles.emit('dust', position, 1, { scale: 0.5 });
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
    if (attackers.size < 2 || !isDue) return;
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
  }

  public update(deltaSeconds: number): void {
    this.time += deltaSeconds;
    for (const [entityId, trail] of this.trails) {
      const position = this.getProjectilePosition(entityId);
      if (!position) {
        this.trails.delete(entityId);
        continue;
      }
      const { style, last } = trail;
      _to.set(position.x, position.z, position.y);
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
  }
}
