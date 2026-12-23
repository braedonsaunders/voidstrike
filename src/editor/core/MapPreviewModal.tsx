'use client';

import { useCallback, useState } from 'react';
import { BaseModal } from '@/components/game/BaseModal';
import { SettingSelect } from '@/components/game-setup';
import type { StartingResources, GameSpeed, AIDifficulty } from '@/store/gameSetupStore';

export interface PreviewSettings {
  startingResources: StartingResources;
  gameSpeed: GameSpeed;
  fogOfWar: boolean;
  aiDifficulty: AIDifficulty;
  numPlayers: number;
}

interface MapPreviewModalProps {
  maxPlayers: number;
  onLaunch: (settings: PreviewSettings) => void;
  onCancel: () => void;
}

export function MapPreviewModal({ maxPlayers, onLaunch, onCancel }: MapPreviewModalProps) {
  const [startingResources, setStartingResources] = useState<StartingResources>('insane');
  const [gameSpeed, setGameSpeed] = useState<GameSpeed>('normal');
  const [fogOfWar, setFogOfWar] = useState(false);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('medium');
  const [numPlayersRaw, setNumPlayers] = useState(2);
  const numPlayers = Math.min(numPlayersRaw, maxPlayers);

  const handleLaunch = useCallback(() => {
    onLaunch({ startingResources, gameSpeed, fogOfWar, aiDifficulty, numPlayers });
  }, [startingResources, gameSpeed, fogOfWar, aiDifficulty, numPlayers, onLaunch]);

  // Build player count options from 2 to maxPlayers
  const playerOptions = [];
  for (let i = 2; i <= maxPlayers; i++) {
    playerOptions.push({ value: String(i), label: `${i} Players` });
  }

  return (
    <div data-race="dominion" className="race-theme">
      <BaseModal title="Test this map" isOpen onClose={onCancel} width="340px">
        <div className="space-y-3">
          {maxPlayers > 2 && (
            <SettingSelect
              label="Players"
              value={String(numPlayers)}
              options={playerOptions}
              onChange={(v) => setNumPlayers(parseInt(v, 10))}
            />
          )}

          <SettingSelect
            label="AI Difficulty"
            value={aiDifficulty}
            options={[
              { value: 'easy', label: 'Easy' },
              { value: 'medium', label: 'Medium' },
              { value: 'hard', label: 'Hard' },
              { value: 'insane', label: 'Insane' },
            ]}
            onChange={setAiDifficulty}
          />

          <SettingSelect
            label="Starting Resources"
            value={startingResources}
            options={[
              { value: 'normal', label: 'Normal' },
              { value: 'high', label: 'High' },
              { value: 'insane', label: 'Insane' },
            ]}
            onChange={setStartingResources}
          />

          <SettingSelect
            label="Game Speed"
            value={gameSpeed}
            options={[
              { value: 'slower', label: '0.5x' },
              { value: 'normal', label: '1x' },
              { value: 'faster', label: '1.5x' },
              { value: 'fastest', label: '2x' },
            ]}
            onChange={setGameSpeed}
          />

          <label className="flex cursor-pointer items-center justify-between py-1 text-sm text-white/70">
            Fog of war
            <input
              type="checkbox"
              checked={fogOfWar}
              onChange={(event) => setFogOfWar(event.target.checked)}
              className="h-4 w-4 accent-(--console-glow)"
            />
          </label>
          <button
            onClick={handleLaunch}
            className="menu-button menu-button-primary w-full !justify-center"
          >
            Play
          </button>
        </div>
      </BaseModal>
    </div>
  );
}
