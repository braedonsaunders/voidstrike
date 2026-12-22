'use client';

import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { useGameStore, type GameState } from '@/store/gameStore';

function describeMode(state: GameState): string | null {
  const { isBuilding, buildingType, commandTargetMode } = state;
  if (isBuilding && buildingType) {
    const name = BUILDING_DEFINITIONS[buildingType]?.name ?? buildingType;
    return `Click where to build the ${name}`;
  }
  if (commandTargetMode === 'attack') return 'Click a target, the ground or the minimap to attack';
  if (commandTargetMode === 'move') return 'Click the ground or the minimap to move there';
  if (commandTargetMode === 'patrol') return 'Click the ground or the minimap to patrol there';
  if (state.isSettingRallyPoint) return 'Click where new units should gather';
  if (state.isRepairMode) return 'Click a building or machine to repair';
  if (state.abilityTargetMode) return 'Click a target';
  if (state.isLandingMode) return 'Click where to land';
  return null;
}

/** Says what the next click does, while it does something special. */
export function ModeHint() {
  const hint = useGameStore(describeMode);
  if (!hint) return null;
  return (
    <p className="game-panel pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 px-4 py-2 text-sm text-void-100">
      {hint}
      <kbd className="ml-3 rounded-sm bg-white/10 px-1.5 py-0.5 font-mono text-xs">Esc</kbd>
      <span className="ml-1.5 text-void-400">to cancel</span>
    </p>
  );
}
