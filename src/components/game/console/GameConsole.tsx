'use client';

import { memo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { CommandCard } from '../CommandCard';
import { Minimap } from '../Minimap';
import { SelectionPanel } from '../SelectionPanel';
import { ControlGroups } from './ControlGroups';
import { GameClock } from './GameClock';
import { CONSOLE_HEIGHT, getConsoleScale, LEFT_END, OPENINGS, RIGHT_END } from './layout';
import { PortraitWindow } from './PortraitWindow';
import { useConsoleRace } from './useConsoleRace';

function onResize(callback: () => void): () => void {
  window.addEventListener('resize', callback);
  return () => window.removeEventListener('resize', callback);
}

function useConsoleScale(): number {
  return useSyncExternalStore(
    onResize,
    () => getConsoleScale(window.innerWidth, window.innerHeight),
    () => 1
  );
}

function Opening({
  place,
  children,
  className = '',
}: {
  place: (typeof OPENINGS)[keyof typeof OPENINGS];
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`pointer-events-auto absolute ${className}`} style={place}>
      {children}
    </div>
  );
}

/**
 * GameConsole - Everything at the lower edge of the screen in one piece: minimap,
 * selection, portrait and orders, in a frame made by the race that uses it.
 */
export const GameConsole = memo(function GameConsole() {
  const race = useConsoleRace();
  const scale = useConsoleScale();
  const art = (part: string): CSSProperties => ({
    backgroundImage: `url(/ui/${race}_${part}.webp)`,
  });

  return (
    <div
      className="game-console pointer-events-none absolute inset-x-0 bottom-0"
      style={{ height: CONSOLE_HEIGHT, zoom: scale }}
    >
      {/* Below the frame, so that its edges cover theirs */}
      <Opening place={OPENINGS.minimap} className="console-map">
        <Minimap />
      </Opening>
      <Opening place={OPENINGS.info} className="console-glass">
        <SelectionPanel />
      </Opening>
      <Opening place={OPENINGS.portrait}>
        <PortraitWindow />
      </Opening>
      <Opening place={OPENINGS.commands} className="console-glass">
        <CommandCard />
      </Opening>

      <div aria-hidden className="absolute inset-0 flex">
        <div className="console-art shrink-0" style={{ ...art('left'), width: LEFT_END }} />
        <div className="console-art -mx-px grow" style={art('middle')} />
        <div className="console-art shrink-0" style={{ ...art('right'), width: RIGHT_END }} />
      </div>

      {/* Clicks on the metal itself must not reach the battlefield */}
      <div className="pointer-events-auto absolute bottom-0 left-0 -z-10 h-[250px] w-[270px]" />
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 -z-10 h-[165px]" />
      <div className="pointer-events-auto absolute bottom-0 right-0 -z-10 h-[230px] w-[540px]" />

      <GameClock />
      <ControlGroups />
    </div>
  );
});
