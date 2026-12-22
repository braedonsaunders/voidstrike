'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { lobbySession } from '@/engine/network/lobby/LobbySession';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { getLobbyState } from './useLobbySync';

export interface UseGameStartOptions {
  guestSlotCount: number;
  connectedGuestCount: number;
}

export interface UseGameStartReturn {
  startGameError: string | null;
  handleStartGame: () => void;
}

/** Starts the match for everyone once every guest is connected. */
export function useGameStart({
  guestSlotCount,
  connectedGuestCount,
}: UseGameStartOptions): UseGameStartReturn {
  const router = useRouter();
  const [startGameError, setStartGameError] = useState<string | null>(null);

  const handleStartGame = useCallback(() => {
    const missing = guestSlotCount - connectedGuestCount;
    if (missing > 0) {
      setStartGameError(`Waiting for ${missing} player(s) to connect...`);
      return;
    }

    // Slots nobody took stay empty in the match
    useGameSetupStore.setState(({ playerSlots }) => ({
      playerSlots: playerSlots.filter(({ type }) => type === 'human' || type === 'ai'),
    }));
    if (guestSlotCount > 0 && !lobbySession.startMatch(getLobbyState())) {
      setStartGameError('A player lost their connection. Try again.');
      return;
    }
    // Nobody else is playing, so the open lobby has served its purpose
    if (guestSlotCount === 0) lobbySession.leave();

    useGameSetupStore.getState().startGame();
    router.push('/game');
  }, [guestSlotCount, connectedGuestCount, router]);

  return { startGameError, handleStartGame };
}
