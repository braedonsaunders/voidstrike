import type { MutableRefObject } from 'react';
import { useCallback, useState } from 'react';
import type { EventBus } from '@/engine/core/EventBus';
import { isBattleSimulatorMode } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';

/** What the loading screen shows, and what happens when it is gone. */
export function useLoadingState(eventBusRef: MutableRefObject<EventBus | null>) {
  const [isLoading, setIsLoading] = useState(true);
  const [{ progress, status }, setState] = useState({ progress: 0, status: 'Initializing' });

  /** `progress` goes from 0 to 100. */
  const setProgress = useCallback(
    (progress: number, status: string) => setState({ progress, status }),
    []
  );

  const handleLoadingComplete = useCallback(() => {
    setIsLoading(false);
    const store = useGameStore.getState();
    store.setGameReady(true);
    // Spectators have no player of their own
    store.syncWithGameSetup();
    // The simulator waits for the player instead
    if (!isBattleSimulatorMode()) eventBusRef.current?.emit('game:countdown');
  }, [eventBusRef]);

  return { isLoading, progress, status, setProgress, handleLoadingComplete };
}
