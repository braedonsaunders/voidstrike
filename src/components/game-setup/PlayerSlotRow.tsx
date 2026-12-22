'use client';

import { X } from 'lucide-react';
import {
  PLAYER_COLORS,
  TEAM_COLORS,
  AIDifficulty,
  PlayerType,
  PlayerSlot,
  TeamNumber,
} from '@/store/gameSetupStore';
import { RACES } from '@/data/races';
import { SELECT_CLASS } from './styles';
import { hexToCSS } from './utils';

interface PlayerSlotRowProps {
  slot: PlayerSlot;
  index: number;
  usedColors: Set<string>;
  onTypeChange: (type: PlayerType) => void;
  onColorChange: (colorId: string) => void;
  onDifficultyChange: (difficulty: AIDifficulty) => void;
  onRaceChange: (race: string) => void;
  onTeamChange: (team: TeamNumber) => void;
  onRemove: () => void;
  canRemove: boolean;
  isLocalPlayer: boolean;
  /** In someone else's lobby only the host changes settings. */
  isReadOnly: boolean;
}

export function PlayerSlotRow({
  slot,
  index,
  usedColors,
  onTypeChange,
  onColorChange,
  onDifficultyChange,
  onRaceChange,
  onTeamChange,
  onRemove,
  canRemove,
  isLocalPlayer,
  isReadOnly,
}: PlayerSlotRowProps) {
  const isActive = slot.type === 'human' || slot.type === 'ai';
  const { isGuest } = slot;
  const isFixed = Boolean(isGuest) || isReadOnly;
  const label = `Player ${index + 1}`;
  const race = RACES.find(({ id }) => id === slot.faction);
  const isYou = isLocalPlayer || (slot.type === 'human' && !isGuest && !isReadOnly);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span
          className="h-6 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: hexToCSS(getColor(slot.colorId)) }}
        />
        {isGuest || isLocalPlayer ? (
          <span className="min-w-0 flex-1 truncate text-sm">
            {isGuest ? slot.guestName || 'Guest' : slot.name || 'You'}
          </span>
        ) : (
          <select
            value={slot.type}
            disabled={isReadOnly}
            aria-label={`${label} type`}
            onChange={(event) => onTypeChange(event.target.value as PlayerType)}
            className={`${SELECT_CLASS} min-w-0 flex-1`}
          >
            {(index === 0 || slot.type === 'human') && (
              <option value="human">{index === 0 && !isReadOnly ? 'You' : 'Player'}</option>
            )}
            <option value="ai">Computer</option>
            {index > 0 && <option value="open">Open</option>}
            {index > 0 && <option value="closed">Closed</option>}
          </select>
        )}
        {isActive && (
          <select
            value={slot.faction}
            disabled={isFixed && !isLocalPlayer}
            aria-label={`${label} race`}
            title={race?.description}
            onChange={(event) => onRaceChange(event.target.value)}
            className={SELECT_CLASS}
          >
            {RACES.map(({ id, name, description }) => (
              <option key={id} value={id} title={description}>
                {name}
              </option>
            ))}
          </select>
        )}
        {slot.type === 'ai' && (
          <select
            value={slot.aiDifficulty}
            disabled={isReadOnly}
            aria-label={`${label} difficulty`}
            onChange={(event) => onDifficultyChange(event.target.value as AIDifficulty)}
            className={SELECT_CLASS}
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
            <option value="insane">Insane</option>
          </select>
        )}
        {isActive && (
          <select
            value={slot.team}
            onChange={(event) => onTeamChange(Number(event.target.value) as TeamNumber)}
            disabled={isFixed}
            aria-label={`${label} team`}
            className={SELECT_CLASS}
          >
            {Object.entries(TEAM_COLORS).map(([team, { name }]) => (
              <option key={team} value={team}>
                {name}
              </option>
            ))}
          </select>
        )}
        {canRemove && !isLocalPlayer && (
          <button
            onClick={onRemove}
            aria-label={isGuest ? 'Kick player' : 'Remove player'}
            title={isGuest ? 'Kick player' : 'Remove player'}
            className="p-1 text-white/50 transition-colors hover:text-red-300"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {isActive && !isFixed && (
        <div className="flex gap-1.5 pl-3.5" role="group" aria-label={`${label} color`}>
          {PLAYER_COLORS.map((color) => {
            const isChosen = slot.colorId === color.id;
            return (
              <button
                key={color.id}
                onClick={() => onColorChange(color.id)}
                title={color.name}
                aria-label={color.name}
                aria-pressed={isChosen}
                disabled={!isChosen && usedColors.has(color.id)}
                className={`h-5 w-5 rounded-full transition-transform disabled:pointer-events-none disabled:opacity-20 ${
                  isChosen ? 'ring-2 ring-white ring-offset-2 ring-offset-black' : 'hover:scale-115'
                }`}
                style={{ backgroundColor: hexToCSS(color.hex) }}
              />
            );
          })}
        </div>
      )}
      {isYou && <p className="pl-3.5 text-xs text-white/60">{race?.description}</p>}
    </div>
  );
}

function getColor(colorId: string): number {
  return PLAYER_COLORS.find(({ id }) => id === colorId)?.hex ?? 0x808080;
}
