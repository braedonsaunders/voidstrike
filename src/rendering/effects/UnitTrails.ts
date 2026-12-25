import * as THREE from 'three/webgpu';
import { getUnitLook } from '@/data/looks';
import { getAltitude, getModelSize, MODELS, type TrailType } from '@/data/models';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { Velocity } from '@/engine/components/Velocity';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { SceneLights } from '../SceneLights';
import { getPilotedId, getTiltShift, isSteered, pilotBody } from '@/store/pilotStore';
import type { Terrain } from '../Terrain';
import type { Particles } from './Particles';
import type { ParticleType } from './particleLooks';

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

const MAX_DISTANCE = 110;
const MOVING_STATES = new Set(['moving', 'attackmoving', 'patrolling', 'gathering']);
const WELD_COLOR = new THREE.Color(0x9fd4ff);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const NO_SHIFT = { ahead: 0, up: 0 };
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _point = new THREE.Vector3();
const _direction = new THREE.Vector3();

/** Dust behind tracks, flames behind jets, foam behind ships. */
export class UnitTrails {
  private time = 0;

  constructor(
    private readonly world: IWorldProvider,
    private readonly terrain: Terrain,
    private readonly particles: Particles,
    private readonly lights: SceneLights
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

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    for (const entity of this.world.getEntitiesWith('Transform', 'Unit')) {
      const unit = entity.get<Unit>('Unit');
      const transform = entity.get<Transform>('Transform');
      if (unit?.state === 'building' && transform) this.weld(entity, unit, transform, deltaSeconds);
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
        for (const [along, up, across] of points) {
          if (Math.random() > perSecond * deltaSeconds) continue;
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
            scale,
            color,
          });
        }
      }
    }
  }
}
