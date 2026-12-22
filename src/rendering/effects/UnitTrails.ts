import * as THREE from 'three/webgpu';
import { getAltitude, getModelSize, MODELS, type TrailType } from '@/data/models';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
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
    color: new THREE.Color(0x5aa8ff),
  },
  vapor: { particle: 'steam', direction: new THREE.Vector3(-1, 0, 0), spread: 0.2 },
  wake: {
    particle: 'steam',
    direction: new THREE.Vector3(-0.7, 0.35, 0),
    spread: 0.8,
    color: new THREE.Color(0xe8f4f8),
  },
  bubbles: {
    particle: 'steam',
    direction: new THREE.Vector3(-0.3, 1, 0),
    spread: 0.6,
    color: new THREE.Color(0xb8e0ea),
  },
};

const MAX_DISTANCE = 110;
const MOVING_STATES = new Set(['moving', 'attackmoving', 'patrolling', 'gathering']);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _point = new THREE.Vector3();
const _direction = new THREE.Vector3();

/** Dust behind tracks, flames behind jets, foam behind ships. */
export class UnitTrails {
  constructor(
    private readonly world: IWorldProvider,
    private readonly terrain: Terrain,
    private readonly particles: Particles
  ) {}

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    for (const entity of this.world.getEntitiesWith('Transform', 'Unit')) {
      const unit = entity.get<Unit>('Unit');
      const transform = entity.get<Transform>('Transform');
      const trails = unit && MODELS[unit.unitId]?.trails;
      if (!trails || !transform || unit.isCloaked) continue;
      const { x, y, rotation } = transform;
      const base = this.terrain.getHeightAt(x, y) + (unit.isFlying ? getAltitude(unit.unitId) : 0);
      if (camera.position.distanceTo(_point.set(x, base, y)) > MAX_DISTANCE) continue;

      const { length, width, height } = getModelSize(unit.unitId);
      const isMoving = MOVING_STATES.has(unit.state);
      for (const { type, points, perSecond, scale, isConstant } of trails) {
        if (!isMoving && !isConstant) continue;
        const { particle, direction, spread, color } = LOOKS[type];
        for (const [along, up, across] of points) {
          if (Math.random() > perSecond * deltaSeconds) continue;
          _point.set(along * length, up * height, across * width).applyAxisAngle(Y_AXIS, rotation);
          _point.add(new THREE.Vector3(x, base, y));
          _direction.copy(direction).applyAxisAngle(Y_AXIS, rotation);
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
