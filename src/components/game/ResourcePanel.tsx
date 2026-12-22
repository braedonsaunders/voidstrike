'use client';

import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import { useUIStore } from '@/store/uiStore';
import { formatGameTime } from './console/GameClock';

/** Numbers run to their new value instead of jumping, in this time. */
const COUNT_MS = 260;

function useCounting(value: number): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now();
    const first = from.current;
    let frame = 0;
    const step = (now: number): void => {
      const share = Math.min(1, (now - start) / COUNT_MS);
      from.current = Math.round(first + (value - first) * share);
      setShown(from.current);
      if (share < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

function FrameRate() {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let frames = 0;
    let since = performance.now();
    let frame = 0;
    const count = (now: number): void => {
      frames++;
      if (now - since >= 1000) {
        setFps(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
      frame = requestAnimationFrame(count);
    };
    frame = requestAnimationFrame(count);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <span className="font-mono text-xs text-green-300">{fps} FPS</span>;
}

function Resource({
  icon,
  label,
  children,
  tone = 'text-white',
}: {
  icon: string;
  label: string;
  children: ReactNode;
  tone?: string;
}) {
  return (
    <div className="flex items-center gap-1.5" title={label}>
      {/* eslint-disable-next-line @next/next/no-img-element -- tiny, and already in its final format */}
      <img src={`/ui/${icon}.webp`} alt="" className="h-8 w-8" draggable={false} />
      <span className={`resource-count min-w-[2.6ch] font-mono text-[17px] font-semibold ${tone}`}>
        {children}
      </span>
    </div>
  );
}

/** What the player can spend, in the corner where every strategy game has it. */
export const ResourcePanel = memo(function ResourcePanel() {
  const minerals = useCounting(useGameStore((state) => state.minerals));
  const plasma = useCounting(useGameStore((state) => state.plasma));
  const supply = useGameStore((state) => state.supply);
  const maxSupply = useGameStore((state) => state.maxSupply);
  const gameTime = useGameStore((state) => state.gameTime);
  const showFPS = useUIStore((state) => state.showFPS);
  const isSpectator = useGameSetupStore((state) => state.isSpectator());
  const isSupplyBlocked = supply >= maxSupply && maxSupply > 0;

  return (
    <div className="flex h-9 items-center gap-5">
      {showFPS && <FrameRate />}
      {isSpectator ? (
        <span className="resource-count font-mono text-sm text-amber-300">
          Watching {formatGameTime(gameTime)}
        </span>
      ) : (
        <>
          <Resource icon="minerals" label="Minerals">
            {minerals}
          </Resource>
          <Resource icon="plasma" label="Plasma">
            {plasma}
          </Resource>
          <Resource
            icon="supply"
            label="Supply"
            tone={isSupplyBlocked ? 'text-red-400 animate-pulse' : 'text-white'}
          >
            {supply}/{maxSupply}
          </Resource>
        </>
      )}
    </div>
  );
});
