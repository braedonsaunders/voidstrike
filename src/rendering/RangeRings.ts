import * as THREE from 'three/webgpu';
import type { Building } from '@/engine/components/Building';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { useGameStore } from '@/store/gameStore';
import { useUIStore } from '@/store/uiStore';
import type { EntityOverlays } from './EntityOverlays';
import { ATTACK_RANGE_COLOR, VISION_RANGE_COLOR } from './overlayColors';

/** Length of the straight pieces a ring is made of. Fits a whole number of dashes. */
const PIECE = 2;
const LIFT = 0.25;

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();

/** While a key is held, shows how far selected units and buildings can shoot or see. */
export class RangeRings {
  constructor(
    private readonly world: IWorldProvider,
    private readonly overlays: EntityOverlays,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {}

  public update(): void {
    const { showAttackRange, showVisionRange } = useUIStore.getState().overlaySettings;
    if (!showAttackRange && !showVisionRange) return;

    for (const entityId of useGameStore.getState().selectedUnits) {
      const entity = this.world.getEntity(entityId);
      const transform = entity?.get<Transform>('Transform');
      const fighter = entity?.get<Unit>('Unit') ?? entity?.get<Building>('Building');
      if (!transform || !fighter) continue;
      if (showAttackRange) this.draw(transform, fighter.attackRange, ATTACK_RANGE_COLOR);
      if (showVisionRange) this.draw(transform, fighter.sightRange, VISION_RANGE_COLOR);
    }
  }

  private draw({ x, y }: Transform, radius: number | undefined, color: THREE.Color): void {
    if (!radius) return;
    const pieces = Math.max(8, Math.round((radius * 2 * Math.PI) / PIECE));
    for (let i = 0; i <= pieces; i++) {
      const angle = (i / pieces) * 2 * Math.PI;
      const pointX = x + Math.cos(angle) * radius;
      const pointY = y + Math.sin(angle) * radius;
      _to.set(pointX, this.getHeightAt(pointX, pointY) + LIFT, pointY);
      if (i > 0) this.overlays.addPath(_from, _to, color);
      _from.copy(_to);
    }
  }
}
