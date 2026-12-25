import * as THREE from 'three/webgpu';
import { getModelSize } from '@/data/models';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Transform } from '@/engine/components/Transform';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getPilotedId } from '@/store/pilotStore';
import type { SceneLights } from '../SceneLights';
import { getAnchor } from './anchors';
import type { GroundMarks } from './GroundMarks';
import type { Particles } from './Particles';

/** What the simulation tells about units that an ability has done something to. */
interface AffectedUnit {
  unitId: string;
  isCloaked: boolean;
  isMechanical: boolean;
  isFlying: boolean;
  isNaval: boolean;
  buffs: readonly string[];
  healTargetId: number | null;
  timeLeft: number | null;
  state: string;
  currentMode: string;
  isMining: boolean;
  repairTargetId: number | null;
  gatherTargetId: number | null;
}

interface AffectedBuilding extends Building {
  isBoosted: boolean;
}

const RAGE = new THREE.Color(0xff2a18);
const MATRIX = new THREE.Color(0xb450ff);
const WEAKNESS = new THREE.Color(0xff7a1a);
const FROST = new THREE.Color(0x7fd0ff);
const BURN = new THREE.Color(0xff9a3a);
const WELD = new THREE.Color(0x9fd8ff);
const HEAL = new THREE.Color(0x4dff9a);
const HASTE = { power: new THREE.Color(0x38f0d8), growth: new THREE.Color(0xa8f020) };
const GOLD = new THREE.Color(0xffc23a);
const UP = new THREE.Vector3(0, 1, 0);
/** Modes in which weapons are ready to burn. */
const HOT_MODES = new Set(['inferno']);
const MAX_DISTANCE = 110;
/** Shares of the health, and meters across. */
const SMOKES_FROM = 0.5;
const BURNS_FROM = 0.25;
const SMALLEST_FIRE = 1.6;

const _center = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _back = new THREE.Vector3();

/**
 * StatusEffects - Shows for as long as it lasts what abilities have done to somebody: stimmed
 * soldiers burn with rage, machines that are shut down sit in a cage of lightning.
 */
export class StatusEffects {
  constructor(
    private readonly world: IWorldProvider,
    private readonly particles: Particles,
    private readonly marks: GroundMarks,
    private readonly lights: SceneLights,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {}

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    for (const entity of this.world.getEntitiesWith('Transform', 'Unit')) {
      const unit = entity.get<AffectedUnit>('Unit');
      if (!unit || unit.isCloaked) continue;
      if (unit.isMechanical) this.smoulder(entity, deltaSeconds, camera);
      const isVisitor = unit.timeLeft !== null;
      const isChanging = unit.state === 'transforming' || HOT_MODES.has(unit.currentMode);
      const isAffected = unit.buffs.length > 0 || unit.healTargetId !== null || isVisitor;
      if (!isAffected && !isChanging && unit.repairTargetId === null) continue;
      const size = getAnchor(entity, this.getHeightAt, _center);
      if (camera.position.distanceTo(_center) > MAX_DISTANCE) continue;

      for (const buff of unit.buffs) this.showBuff(buff, entity, unit, size, deltaSeconds);
      if (unit.healTargetId !== null) this.heal(unit.healTargetId, deltaSeconds);
      if (isVisitor) this.sparkle(unit, size, deltaSeconds);
      if (unit.repairTargetId !== null) this.weld(unit.repairTargetId, deltaSeconds);
      if (isChanging) this.change(entity, unit, size, deltaSeconds);
    }
    for (const entity of this.world.getEntitiesWith('Transform', 'Building')) {
      const building = entity.get<AffectedBuilding>('Building');
      if (building?.isBoosted) this.hasten(entity, building, deltaSeconds);
    }
  }

  /** Machines smoke when they have taken a lot, and burn before they fall apart. */
  private smoulder(entity: IEntity, seconds: number, camera: THREE.Camera): void {
    const health = entity.get<Health>('Health');
    const share = health ? health.current / health.max : 1;
    if (share >= SMOKES_FROM || share <= 0) return;
    const size = getAnchor(entity, this.getHeightAt, _center);
    if (size < SMALLEST_FIRE || camera.position.distanceTo(_center) > MAX_DISTANCE) return;
    const badly = 1 - share / SMOKES_FROM;
    const reach = Math.min(1.6, size * 0.28);
    // Whoever drives it has to see past their own smoke
    const amount = entity.id === getPilotedId() ? 0.3 : 1;
    if (Math.random() < (4 + badly * 12) * amount * seconds) {
      this.particles.emit('smoke', _center, 1, {
        scale: 0.3 + reach * 0.4 * (0.5 + badly),
        radius: reach * 0.5,
        direction: UP,
        spread: 0.25,
      });
    }
    if (share > BURNS_FROM) return;
    if (Math.random() < 14 * seconds) {
      this.particles.emit('fire', _center, 1, {
        scale: 0.16 + reach * 0.2,
        radius: reach * 0.55,
        direction: UP,
        spread: 0.3,
      });
    }
    if (Math.random() < 3 * seconds) this.particles.emit('spark', _center, 3, { scale: 0.6 });
  }

  private showBuff(
    buff: string,
    entity: IEntity,
    unit: AffectedUnit,
    size: number,
    seconds: number
  ): void {
    switch (buff) {
      case 'stim':
        this.pulse(entity.id, size, RAGE, 0.5, seconds);
        this.particles.emit('energy', _center, 34 * seconds, {
          scale: 0.7 + size * 0.2,
          radius: size * 0.25,
          direction: UP,
          spread: 0.5,
          color: RAGE,
        });
        this.particles.emit('spark', _center, 18 * seconds, { scale: 0.55, color: RAGE });
        if (Math.random() < 3 * seconds) this.lights.flash(_center, RAGE, 14, 4, 0.3);
        break;
      case 'interference_matrix':
        this.pulse(entity.id, size * 0.75, MATRIX, 0.8, seconds);
        this.cage(size, seconds);
        break;
      case 'anti_armor_missile':
        this.pulse(entity.id, size * 0.7, WEAKNESS, 1, seconds);
        this.particles.emit('spark', _center, 16 * seconds, {
          radius: size * 0.35,
          scale: 0.5,
          color: WEAKNESS,
        });
        break;
      case 'concussive_shells':
        this.pulse(entity.id, size * 0.6, FROST, 0.6, seconds);
        this.particles.emit('steam', _center, 6 * seconds, {
          radius: size * 0.3,
          scale: 0.5,
          color: FROST,
        });
        break;
      case 'afterburners':
      case 'boost':
        this.burn(entity, unit, seconds);
        break;
    }
  }

  /** Rings that keep coming, a new one each time the last one is gone. */
  private pulse(
    id: number,
    radius: number,
    color: THREE.Color,
    period: number,
    seconds: number
  ): void {
    const time = (performance.now() / 1000 + id * 0.37) % period;
    if (time >= seconds) return;
    const { x, z } = _center;
    const lift = Math.max(0, _center.y - this.getHeightAt(x, z) - 1);
    this.marks.addRing(
      x,
      z,
      { color, from: radius * 0.6, to: radius * 1.25, seconds: period },
      lift
    );
  }

  /** Lightning around somebody, from one point of a ball to the next. */
  private cage(size: number, seconds: number): void {
    if (Math.random() > 26 * seconds) return;
    const radius = size * 0.6 + 0.3;
    _from.randomDirection().multiplyScalar(radius).add(_center);
    _to.randomDirection().multiplyScalar(radius).add(_center);
    this.particles.emitBeam(_from, _to, 0.16, MATRIX);
    this.particles.emit('energy', _to, 1, { scale: 0.5, color: MATRIX });
    if (Math.random() < 0.25) this.lights.flash(_center, MATRIX, 40, 7, 0.15);
  }

  /** Long flames behind everything that has an engine. */
  private burn(entity: IEntity, unit: AffectedUnit, seconds: number): void {
    const { rotation } = entity.get<Transform>('Transform')!;
    const { length, width } = getModelSize(unit.unitId);
    _back.set(-1, 0, 0).applyAxisAngle(UP, rotation);
    for (const side of [-0.22, 0.22]) {
      _from
        .set(-length * 0.45, 0, side * width)
        .applyAxisAngle(UP, rotation)
        .add(_center);
      if (unit.isNaval) _from.y -= 0.3;
      this.particles.emit('fire', _from, 15 * seconds, {
        direction: _back,
        spread: 0.08,
        scale: 0.62,
      });
      this.particles.emit('energy', _from, 9 * seconds, {
        direction: _back,
        spread: 0.06,
        scale: 0.6,
        color: BURN,
      });
      if (unit.isNaval) {
        this.particles.emit('steam', _from, 26 * seconds, {
          direction: _back,
          spread: 0.7,
          scale: 1.3,
        });
      }
    }
    if (Math.random() < 5 * seconds) this.lights.flash(_from, BURN, 14, 6, 0.2);
  }

  /** A ray from the healer, whose middle is in `_center`, to whom it helps. */
  private heal(targetId: number, seconds: number): void {
    const target = this.world.getEntity(targetId);
    const health = target?.get<Health>('Health');
    if (!target || !health || health.current >= health.max) return;
    const size = getAnchor(target, this.getHeightAt, _to);
    if (Math.random() < 30 * seconds) this.particles.emitBeam(_center, _to, 0.24, HEAL);
    this.particles.emit('energy', _to, 12 * seconds, {
      direction: UP,
      spread: 0.35,
      radius: size * 0.4,
      scale: 0.55,
      color: HEAL,
    });
    if (Math.random() < 4 * seconds) this.lights.flash(_to, HEAL, 22, 5, 0.25);
  }

  /** Sparks where a worker mends a machine or a building. */
  private weld(targetId: number, seconds: number): void {
    const target = this.world.getEntity(targetId);
    if (!target) return;
    const size = getAnchor(target, this.getHeightAt, _to);
    _from.subVectors(_center, _to).setY(0);
    const away = Math.min(_from.length(), size * 0.5);
    _from.setLength(away).add(_to);
    this.particles.emit('spark', _from, 70 * seconds, { scale: 0.7 });
    this.particles.emit('flash', _from, 10 * seconds, { scale: 0.4, color: WELD });
    if (Math.random() < 9 * seconds) this.lights.flash(_from, WELD, 14, 5, 0.1);
  }

  /** Hydraulics and sparks while it changes, and afterwards the heat of what it has become. */
  private change(entity: IEntity, unit: AffectedUnit, size: number, seconds: number): void {
    if (unit.state === 'transforming') {
      this.particles.emit('steam', _center, 34 * seconds, { radius: size * 0.4, scale: 0.9 });
      this.particles.emit('spark', _center, 40 * seconds, { radius: size * 0.35, scale: 0.7 });
      if (Math.random() < 8 * seconds) this.lights.flash(_center, BURN, 40, 7, 0.12);
      return;
    }
    const { rotation } = entity.get<Transform>('Transform')!;
    const isInferno = unit.currentMode === 'inferno';
    for (const side of [-0.3, 0.3]) {
      _from.set(size * 0.55, isInferno ? 0.1 : 0.55, side * size).applyAxisAngle(UP, rotation);
      _from.add(_center);
      if (isInferno) this.particles.emit('fire', _from, 9 * seconds, { scale: 0.32 });
      else this.particles.emit('energy', _from, 9 * seconds, { scale: 0.4, color: BURN });
    }
  }

  /** Somebody who is only here for a while glitters, and cuts minerals from afar. */
  private sparkle(unit: AffectedUnit, size: number, seconds: number): void {
    const target = unit.gatherTargetId === null ? null : this.world.getEntity(unit.gatherTargetId);
    if (unit.isMining && target) {
      const { x, y } = target.get<Transform>('Transform')!;
      _to.set(x, this.getHeightAt(x, y) + 0.9, y);
      if (Math.random() < 24 * seconds) this.particles.emitBeam(_center, _to, 0.2, GOLD);
      this.particles.emit('spark', _to, 40 * seconds, { scale: 0.6, color: GOLD });
      if (Math.random() < 6 * seconds) this.lights.flash(_to, GOLD, 30, 6, 0.2);
    }
    this.particles.emit('spark', _center, 5 * seconds, {
      radius: size * 0.4,
      scale: 0.4,
      color: GOLD,
    });
  }

  private hasten(entity: IEntity, building: AffectedBuilding, seconds: number): void {
    const { x, y } = entity.get<Transform>('Transform')!;
    const color = building.faction === 'swarm' ? HASTE.growth : HASTE.power;
    _center.set(x, this.getHeightAt(x, y) + 0.4, y);
    this.pulse(entity.id, building.width * 0.62, color, 0.8, seconds);
    this.particles.emit('energy', _center, 26 * seconds, {
      direction: UP,
      spread: 0.12,
      radius: building.width * 0.45,
      scale: 1.1,
      color,
    });
    if (Math.random() < 3 * seconds) this.lights.flash(_center, color, 50, building.width * 2, 0.4);
  }
}
