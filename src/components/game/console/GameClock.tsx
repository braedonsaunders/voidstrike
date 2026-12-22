'use client';

import { useGameStore } from '@/store/gameStore';

export function formatGameTime(seconds: number): string {
  const pad = (value: number): string => String(Math.floor(value)).padStart(2, '0');
  return `${pad(seconds / 60)}:${pad(seconds % 60)}`;
}

/** Sits in the frame above the minimap. */
export function GameClock() {
  const gameTime = useGameStore((state) => state.gameTime);
  return (
    <time className="console-readout absolute left-[34px] top-[74px] z-10 font-mono text-[13px]">
      {formatGameTime(gameTime)}
    </time>
  );
}
