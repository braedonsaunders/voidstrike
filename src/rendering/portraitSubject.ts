import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { isBase } from '@/data/factions';
import { MODELS } from '@/data/models';
import { sortByLeadership } from '@/data/selectionLeader';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Resource } from '@/engine/components/Resource';
import { getUnitLook } from '@/data/looks';
import type { Selectable } from '@/engine/components/Selectable';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { getLocalPlayerId, getPlayerColor } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import type { PortraitSubject } from './Portrait';

const _color = new THREE.Color();

function describe(entity: IEntity): PortraitSubject | null {
  const building = entity.get<Building>('Building');
  const unit = entity.get<Unit>('Unit');
  const modelId =
    (unit && getUnitLook(unit).modelId) ??
    building?.buildingId ??
    entity.get<Resource>('Resource')?.resourceType;
  if (!modelId || !(modelId in MODELS)) return null;
  const health = entity.get<Health>('Health');
  const share = health && building?.state !== 'constructing' ? health.current / health.max : 1;
  return {
    entityId: entity.id,
    modelId,
    color: _color.set(getPlayerColor(entity.get<Selectable>('Selectable')?.playerId ?? '')),
    race:
      (UNIT_DEFINITIONS[unit?.unitId ?? modelId] ?? BUILDING_DEFINITIONS[modelId])?.faction ?? '',
    damage: THREE.MathUtils.clamp(0.7 - share, 0, 0.6),
  };
}

/** Whoever leads the selection, or the player's base while nobody is. */
export function getPortraitSubject(): PortraitSubject | null {
  const world = RenderStateWorldAdapter.getInstance();
  const { selectedUnits, leadingKind } = useGameStore.getState();
  const selected = selectedUnits.flatMap((id) => world.getEntity(id) ?? []);
  for (const entity of sortByLeadership(selected, leadingKind)) {
    const subject = describe(entity);
    if (subject) return subject;
  }
  // Whoever only watches sees the first base there is
  const playerId = getLocalPlayerId();
  for (const entity of world.getEntitiesWith('Building', 'Selectable')) {
    if (playerId && entity.get<Selectable>('Selectable')?.playerId !== playerId) continue;
    if (isBase(entity.get<Building>('Building')!.buildingId)) return describe(entity);
  }
  return null;
}
