'use client';

import { useEffect } from 'react';
import { MusicPlayer } from '@/audio/MusicPlayer';
import { useConsoleRace } from './console/useConsoleRace';
import type { PlayerStats } from '@/engine/systems/GameStateSystem';
import { enableSpectatorMode, getPlayerColor, useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore, type MatchResult } from '@/store/gameStore';

const TITLES: Record<MatchResult['outcome'], { text: string; color: string }> = {
  victory: { text: 'Victory', color: 'text-green-400' },
  defeat: { text: 'Defeat', color: 'text-red-400' },
  draw: { text: 'Draw', color: 'text-yellow-300' },
  over: { text: 'Game Over', color: 'text-void-200' },
};

const COLUMNS: Array<{ name: string; getValue: (stats: PlayerStats) => number }> = [
  { name: 'Units made', getValue: (stats) => stats.unitsProduced },
  { name: 'Units lost', getValue: (stats) => stats.unitsLost },
  { name: 'Kills', getValue: (stats) => stats.unitsKilled },
  { name: 'Built', getValue: (stats) => stats.buildingsConstructed },
  { name: 'Destroyed', getValue: (stats) => stats.buildingsDestroyed },
  { name: 'Minerals', getValue: (stats) => stats.resourcesGathered.minerals },
  { name: 'Plasma', getValue: (stats) => stats.resourcesGathered.plasma },
  { name: 'APM', getValue: (stats) => stats.apm },
];

function describe(result: MatchResult, winners: string): string {
  const didSurrender = result.reason === 'surrender';
  switch (result.outcome) {
    case 'victory':
      return didSurrender ? 'The enemy surrendered' : 'The enemy was destroyed';
    case 'defeat':
      return didSurrender ? 'You surrendered' : 'Your last base was destroyed';
    case 'draw':
      return 'Nobody was left standing';
    case 'over':
      return `${winners} won`;
  }
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/** How the match ended, with what everyone did in it. */
export function MatchResultDialog() {
  const result = useGameStore((state) => state.matchResult);
  const playerSlots = useGameSetupStore((state) => state.playerSlots);
  const isEditorPreview = useGameSetupStore((state) => state.isEditorPreview);

  const race = useConsoleRace();
  const outcome = result?.outcome;
  useEffect(() => {
    if (outcome === 'victory' || outcome === 'defeat') {
      MusicPlayer.playSpecialTrack(`${outcome}_${race}`);
    }
  }, [outcome, race]);

  if (!result) return null;

  const getName = (id: string): string => playerSlots.find((slot) => slot.id === id)?.name ?? id;
  const title = TITLES[result.outcome];
  const close = (): void => {
    if (result.isStillRunning) enableSpectatorMode();
    useGameStore.setState({ matchResult: null });
    MusicPlayer.play(`${race}_calm`);
  };
  const goTo = (path: string): void => {
    window.location.href = path;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title.text}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="game-window w-[860px] px-2 text-center">
        <h2
          className={`match-result font-display text-7xl font-bold uppercase tracking-[0.14em] ${title.color}`}
        >
          {title.text}
        </h2>
        <p className="mt-3 text-lg text-white">
          {describe(result, result.winningPlayers.map(getName).join(' and '))}
        </p>
        <p className="mt-1 text-sm text-void-300">Match time {formatDuration(result.duration)}</p>

        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/15 text-xs text-white/55">
                <th className="py-2 pr-4 text-left font-normal">Player</th>
                {COLUMNS.map(({ name }) => (
                  <th key={name} className="px-2 py-2 text-right font-normal">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {playerSlots
                .filter(({ id }) => result.stats[id])
                .map(({ id }) => (
                  <tr key={id} className="border-b border-white/5">
                    <th className="py-2 pr-4 text-left font-medium text-white">
                      <span
                        className="mr-2 inline-block h-2.5 w-2.5 rounded-xs"
                        style={{
                          backgroundColor: `#${getPlayerColor(id).toString(16).padStart(6, '0')}`,
                        }}
                      />
                      {getName(id)}
                      {result.winningPlayers.includes(id) && (
                        <span className="ml-2 text-xs text-green-400">winner</span>
                      )}
                    </th>
                    {COLUMNS.map(({ name, getValue }) => (
                      <td key={name} className="px-2 py-2 text-right font-mono text-void-200">
                        {Math.round(getValue(result.stats[id])).toLocaleString('en-US')}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button onClick={close} className="menu-button">
            {result.isStillRunning ? 'Keep Watching' : 'Look Around'}
          </button>
          <button onClick={() => goTo('/')} className="menu-button">
            Main Menu
          </button>
          <button
            onClick={() => goTo(isEditorPreview ? '/game/setup/editor' : '/game/setup')}
            className="menu-button menu-button-primary"
          >
            {isEditorPreview ? 'Back to Editor' : 'New Game'}
          </button>
        </div>
      </div>
    </div>
  );
}
