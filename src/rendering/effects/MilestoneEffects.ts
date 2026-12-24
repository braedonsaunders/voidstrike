import * as THREE from 'three/webgpu';
import type { EventBus } from '@/engine/core/EventBus';
import type { Building } from '@/engine/components/Building';
import type { Transform } from '@/engine/components/Transform';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { SceneLights } from '../SceneLights';
import { getAnchor } from './anchors';
import type { GroundMarks } from './GroundMarks';
import type { Particles } from './Particles';

const DONE = new THREE.Color(0x7cf0ff);
const IMPROVED = new THREE.Color(0xffd36a);
const UP = new THREE.Vector3(0, 1, 0);

const _center = new THREE.Vector3();

/** Shows on the building itself that something there has just been finished. */
export class MilestoneEffects {
  private readonly unsubscribe: Array<() => void>;

  constructor(
    eventBus: EventBus,
    private readonly world: IWorldProvider,
    private readonly particles: Particles,
    private readonly marks: GroundMarks,
    private readonly lights: SceneLights,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.unsubscribe = [
      eventBus.on<{ entityId: number }>('building:complete', ({ entityId }) =>
        this.celebrate(entityId, DONE)
      ),
      eventBus.on<{ addonId: number }>('building:addon_complete', ({ addonId }) =>
        this.celebrate(addonId, DONE)
      ),
      eventBus.on<{ buildingId: number }>('building:upgraded', ({ buildingId }) =>
        this.celebrate(buildingId, IMPROVED)
      ),
      eventBus.on<{ buildingId: number }>('research:complete', ({ buildingId }) =>
        this.celebrate(buildingId, IMPROVED)
      ),
      eventBus.on<{ entityId: number }>('wall:upgrade_complete', ({ entityId }) =>
        this.celebrate(entityId, IMPROVED)
      ),
      eventBus.on<{ position?: { x: number; y: number } }>('unit:expired', ({ position }) => {
        if (position) this.leave(position.x, position.y);
      }),
    ];
  }

  public dispose(): void {
    for (const unsubscribe of this.unsubscribe) unsubscribe();
  }

  private celebrate(entityId: number, color: THREE.Color): void {
    const entity = this.world.getEntity(entityId);
    const building = entity?.get<Building>('Building');
    if (!entity || !building) return;
    const { x, y } = entity.get<Transform>('Transform')!;
    const size = getAnchor(entity, this.getHeightAt, _center);
    const reach = Math.max(building.width, building.height, 1);
    this.marks.addRing(x, y, { color, from: reach * 0.4, to: reach * 1.05, seconds: 0.9 });
    this.particles.emit('energy', _center, 8 + 5 * reach, {
      color,
      radius: size * 0.45,
      direction: UP,
      spread: 0.3,
      scale: 0.6 + reach * 0.08,
    });
    _center.y += size * 0.5;
    this.lights.flash(_center, color, 14 + 8 * reach, 5 + reach * 2, 0.8);
  }

  /** Whoever was only here for a while takes off again. */
  private leave(x: number, y: number): void {
    _center.set(x, this.getHeightAt(x, y) + 2, y);
    this.particles.emit('steam', _center, 14, { radius: 0.6, scale: 1.2 });
    this.particles.emit('energy', _center, 24, { color: IMPROVED, direction: UP, spread: 0.25 });
    this.marks.addRing(x, y, { color: IMPROVED, from: 1.6, to: 0.2, seconds: 0.6 });
    this.lights.flash(_center, IMPROVED, 60, 8, 0.5);
  }
}
