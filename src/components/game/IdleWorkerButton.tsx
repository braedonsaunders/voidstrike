'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getRenderStateAdapter } from '@/engine/workers';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';

const REFRESH_INTERVAL_MS = 500;

function findIdleWorkers(playerId: string): Array<{ id: number; x: number; y: number }> {
  return getRenderStateAdapter()
    .getEntitiesWith('Unit', 'Transform', 'Selectable')
    .filter((entity) => {
      const unit = entity.get<{ isWorker: boolean; state: string }>('Unit');
      const owner = entity.get<{ playerId: string }>('Selectable');
      return unit?.isWorker && unit.state === 'idle' && owner?.playerId === playerId;
    })
    .map((entity) => {
      const { x, y } = entity.get<{ x: number; y: number }>('Transform')!;
      return { id: entity.id, x, y };
    });
}

/** Shows how many workers have nothing to do, and selects them one after another. */
export function IdleWorkerButton() {
  const playerId = useGameSetupStore((state) => state.localPlayerId);
  const [count, setCount] = useState(0);
  const lastSelected = useRef(-1);

  useEffect(() => {
    if (!playerId) return;
    const refresh = (): void => setCount(findIdleWorkers(playerId).length);
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [playerId]);

  const selectNext = useCallback(() => {
    const workers = playerId ? findIdleWorkers(playerId) : [];
    if (workers.length === 0) return;
    const next = workers.find(({ id }) => id > lastSelected.current) ?? workers[0];
    lastSelected.current = next.id;
    const { selectUnits, moveCameraTo } = useGameStore.getState();
    selectUnits([next.id]);
    moveCameraTo(next.x, next.y);
  }, [playerId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'F1') return;
      event.preventDefault();
      selectNext();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectNext]);

  if (!playerId || count === 0) return null;
  return (
    <button
      onClick={selectNext}
      className="game-button text-sm"
      title="Select the next idle worker (F1)"
    >
      <span className="mr-1 text-yellow-400">!</span>
      {count} idle
    </button>
  );
}
