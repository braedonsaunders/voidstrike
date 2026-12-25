import * as THREE from 'three/webgpu';
import { getUnitLook } from '@/data/looks';
import { getAltitude, getModelSize, MODELS, type TrailType } from '@/data/models';
import { getHandling } from '@/data/piloting';
import { getDodge } from '@/engine/pilot/skill';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { Velocity } from '@/engine/components/Velocity';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { SceneLights } from '../SceneLights';
import { getPilotedId, getTiltShift, isSteered, pilotBody, pilotReadout } from '@/store/pilotStore';
import type { Terrain } from '../Terrain';
import type { Particles } from './Particles';
import type { ParticleType } from './particleLooks';
import { TRACK, type Tracks } from './Tracks';

interface TrailLook {
  particle: ParticleType;
  /** Relative to the unit, whose front is +X. */
  direction: THREE.Vector3;
  spread: number;
  color?: THREE.Color;
}

const LOOKS: Record<TrailType, TrailLook> = {
  dust: { particle: 'dust', direction: new THREE.Vector3(-0.6, 0.6, 0), spread: 0.7 },
  exhaust: { particle: 'smoke', direction: new THREE.Vector3(-0.5, 1, 0), spread: 0.4 },
  thruster: {
    particle: 'energy',
    direction: new THREE.Vector3(-1, 0, 0),
    spread: 0.1,
    // Several overlap and add up, so that each of them is dim
    color: new THREE.Color(0x5aa8ff).multiplyScalar(0.45),
  },
  vapor: { particle: 'steam', direction: new THREE.Vector3(-1, 0, 0), spread: 0.2 },
  wake: { particle: 'spray', direction: new THREE.Vector3(-0.55, 0.6, 0), spread: 0.45 },
  bubbles: {
    particle: 'steam',
    direction: new THREE.Vector3(-0.3, 1, 0),
    spread: 0.6,
    color: new THREE.Color(0xb8e0ea),
  },
};

const BOOST_PER_SECOND = 26;
const BOOST_FIRE = new THREE.Color(0xff8a30);
const BOOST_LIGHT = new THREE.Color(0x48f0dc);
const MAX_DISTANCE = 110;
const OWN_JET = 0.5;
const OWN_DUST = 0.8;
const CHAINED = new Set(['devastator', 'scorcher']);
const MOVING_STATES = new Set(['moving', 'attackmoving', 'patrolling', 'gathering']);
const WELD_COLOR = new THREE.Color(0x9fd4ff);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const NO_SHIFT = { ahead: 0, up: 0 };
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _point = new THREE.Vector3();
const _direction = new THREE.Vector3();

interface TrackKind {
  shape: number;
  /** From one to the next, in meters. */
  stride: number;
  length: number;
  width: number;
  /** How far left and right feet are from the middle. */
  apart: number;
  strength: number;
  isSmall: boolean;
}

const trackKinds = new Map<string, TrackKind | null>();

/** What a unit leaves in the ground, from how it moves and how large it is. */
function getTrackKind(unit: Unit): TrackKind | null {
  const known = trackKinds.get(unit.unitId);
  if (known !== undefined) return known;
  const { length, width, height } = getModelSize(unit.unitId);
  const model = MODELS[unit.unitId];
  let kind: TrackKind | null = null;
  if (unit.isNaval || unit.isFlying || (model?.hover ?? 0) > 0) kind = null;
  else if (CHAINED.has(unit.unitId)) {
    const [stride, strength] = [0.55, 0.5];
    const shape = TRACK.chain;
    kind = { shape, stride, length: 0.75, width, apart: 0, strength, isSmall: false };
  } else if (model?.gait) {
    const size = Math.min(0.95, width * 0.24);
    kind = {
      shape: TRACK.claw,
      stride: Math.max(0.55, length * 0.42),
      length: size,
      width: size,
      apart: width * 0.32,
      strength: 0.42,
      isSmall: length < 2.6,
    };
  } else {
    const size = height * 0.2;
    kind = {
      shape: TRACK.foot,
      stride: height * 0.55,
      length: size,
      width: size * 0.46,
      apart: height * 0.07,
      strength: 0.42,
      isSmall: height < 2,
    };
  }
  trackKinds.set(unit.unitId, kind);
  return kind;
}

/** Those who walk only jump aside. */
function isVehicleBoosted({ unitId, isFlying, isBiological }: Unit): boolean {
  if (isBiological) return false;
  const { kind } = getHandling(unitId, isFlying);
  const age = (performance.now() - pilotReadout.dodgeAt) / 1000;
  return kind !== 'walk' && age < getDodge(kind).seconds;
}

/** The faster it is driven, and the more it slides, the more it throws up. */
function getDrivenAmount(): number {
  if (pilotBody.isAirborne) return 0;
  return Math.min(2, 0.4 + pilotBody.speed * 0.13) + pilotBody.slip * 3;
}

/** Dust behind tracks, flames behind jets, foam behind ships. */
export class UnitTrails {
  private time = 0;
  /** Where everybody has left their last track, and with which foot. */
  private readonly steps = new Map<number, { x: number; y: number; side: number }>();

  constructor(
    private readonly world: IWorldProvider,
    private readonly terrain: Terrain,
    private readonly particles: Particles,
    private readonly lights: SceneLights,
    /** Nobody looks down closely enough on the title screen. */
    private readonly tracks: Tracks | null = null
  ) {}

  /** Sparks where a worker stands and builds. */
  private weld(entity: IEntity, unit: Unit, { x, y, rotation }: Transform, seconds: number): void {
    const velocity = entity.get<Velocity>('Velocity');
    if (unit.targetX !== null) return;
    if (velocity && Math.hypot(velocity.x, velocity.y) > 0.1) return;
    // Bursts with pauses, as when somebody looks at what they have done
    this.time += seconds;
    if (Math.sin(this.time * 2.6 + entity.id * 2.1) < -0.35) return;
    const { height, length } = getModelSize(unit.unitId);
    _direction.set(1, 0, 0).applyAxisAngle(Y_AXIS, rotation);
    _point.set(x, this.terrain.getHeightAt(x, y) + height * 0.55, y);
    _point.addScaledVector(_direction, length * 0.5 + 0.35);
    if (Math.random() < 22 * seconds) {
      this.particles.emit('flash', _point, 1, { scale: 0.32, color: WELD_COLOR });
      this.particles.emit('spark', _point, 3, { scale: 0.6 });
    }
    if (Math.random() < 5 * seconds) this.lights.flash(_point, WELD_COLOR, 18, 5, 0.12);
    if (Math.random() < 3 * seconds) this.particles.emit('trail', _point, 1, { scale: 1.2 });
  }

  /** Flames out of the back of whoever has a boost. */
  private boost(unit: Unit, seconds: number): void {
    if (!isVehicleBoosted(unit) || Math.random() > BOOST_PER_SECOND * seconds) return;
    const { length, width, height } = getModelSize(getUnitLook(unit).modelId);
    const isLight = unit.faction === 'synthesis';
    for (const side of [-1, 1]) {
      _point.set(-length * 0.48, height * 0.35, side * width * 0.2);
      _point.applyAxisAngle(Y_AXIS, pilotBody.rotation);
      _point.x += pilotBody.x;
      _point.y += pilotBody.height;
      _point.z += pilotBody.y;
      _direction.set(-1, 0.12, 0).applyAxisAngle(Y_AXIS, pilotBody.rotation);
      this.particles.emit(isLight ? 'energy' : 'fire', _point, 2, {
        direction: _direction,
        spread: 0.12,
        scale: Math.min(0.5, 0.14 + width * 0.06),
        color: isLight ? BOOST_LIGHT : undefined,
      });
    }
    this.lights.flash(_point, isLight ? BOOST_LIGHT : BOOST_FIRE, 14, 6, 0.08);
  }

  /** Leaves a track after every step, or without a gap for what has chains. */
  private track(entity: IEntity, unit: Unit, transform: Transform, camera: THREE.Camera): void {
    const kind = this.tracks && getTrackKind(unit);
    if (!kind) return;
    const { x, y, rotation } = isSteered(entity.id) ? pilotBody : transform;
    const { shape, stride, length, width, strength, isSmall } = kind;
    let last = this.steps.get(entity.id);
    if (!last) this.steps.set(entity.id, (last = { x, y, side: 1 }));
    const moved = Math.hypot(x - last.x, y - last.y);
    if (moved < stride) return;
    last.x = x;
    last.y = y;
    last.side *= -1;
    // Somebody who appears somewhere else has not walked there
    if (moved > stride * 3) return;
    const away = camera.position.distanceTo(_point.set(x, camera.position.y, y));
    if (away > (isSmall ? MAX_DISTANCE * 0.45 : MAX_DISTANCE)) return;
    if (this.terrain.water?.isWater(x, y)) return;
    const aside = shape === TRACK.chain ? 0 : last.side * kind.apart;
    const [ax, ay] = [Math.sin(rotation) * aside, Math.cos(rotation) * aside];
    this.tracks?.add(x + ax, y + ay, rotation, shape, length, width, strength);
  }

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    this.tracks?.update(deltaSeconds);
    if (this.steps.size > 3000) this.steps.clear();
    for (const entity of this.world.getEntitiesWith('Transform', 'Unit')) {
      const unit = entity.get<Unit>('Unit');
      const transform = entity.get<Transform>('Transform');
      if (unit && transform && !unit.isFlying) this.track(entity, unit, transform, camera);
      if (unit?.state === 'building' && transform) this.weld(entity, unit, transform, deltaSeconds);
      if (unit && isSteered(entity.id)) this.boost(unit, deltaSeconds);
      const trails = unit && MODELS[unit.unitId]?.trails;
      if (!trails || !transform || unit.isCloaked) continue;
      // Their engines are off, or belong to another model
      if (getUnitLook(unit).id !== unit.unitId) continue;
      if (pilotBody.isInside && entity.id === getPilotedId()) continue;
      const isOurs = isSteered(entity.id);
      const { x, y, rotation } = isOurs ? pilotBody : transform;
      const altitude = unit.isFlying ? getAltitude(unit.unitId) : 0;
      const lift = unit.isNaval ? (this.terrain.water?.getSwell(x, y).height ?? 0) : 0;
      const base = isOurs ? pilotBody.height : this.terrain.getHeightAt(x, y) + altitude + lift;
      const tilt = isOurs && pilotBody.isTilting ? pilotBody.pitch : 0;
      const { ahead, up } = isOurs ? getTiltShift() : NO_SHIFT;
      const shift = new THREE.Vector3(ahead, up, 0);
      if (camera.position.distanceTo(_point.set(x, base, y)) > MAX_DISTANCE) continue;

      const { length, width, height } = getModelSize(unit.unitId);
      const isMoving = isOurs ? pilotBody.speed > 0.4 : MOVING_STATES.has(unit.state);
      for (const { type, points, perSecond, scale, isConstant } of trails) {
        if (!isMoving && !isConstant) continue;
        const { particle, direction, spread, color } = LOOKS[type];
        const amount = isOurs && !isConstant ? getDrivenAmount() : 1;
        for (const [along, up, across] of points) {
          if (Math.random() > perSecond * amount * deltaSeconds) continue;
          _point
            .set(along * length, up * height, across * width)
            .applyAxisAngle(Z_AXIS, tilt)
            .add(shift)
            .applyAxisAngle(Y_AXIS, rotation);
          _point.add(new THREE.Vector3(x, base, y));
          _direction.copy(direction).applyAxisAngle(Z_AXIS, tilt).applyAxisAngle(Y_AXIS, rotation);
          this.particles.emit(particle, _point, 1, {
            direction: _direction,
            spread,
            // Seen from right behind it, the usual flames would hide all of it
            scale: isOurs && isConstant ? scale * OWN_JET : isOurs ? scale * OWN_DUST : scale,
            color,
          });
        }
      }
    }
  }
}
