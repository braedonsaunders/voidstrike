'use client';

import { X } from 'lucide-react';
import { GameIcon } from '@/components/ui/GameIcon';
import { RACES } from '@/data/races';
import {
  TEAM_COLORS,
  AIDifficulty,
  PlayerType,
  PlayerSlot,
  TeamNumber,
} from '@/store/gameSetupStore';
import { ColorPicker } from './ColorPicker';
import { SELECT_CLASS } from './styles';

interface PlayerSlotRowProps {
  slot: PlayerSlot;
  index: number;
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

const EMPTY_SLOT_NOTES: Partial<Record<PlayerType, string>> = {
  open: 'Waiting for a friend to join',
  closed: 'Nobody plays here',
};

/** One player on one line, so that a full match fits on the screen. */
export function PlayerSlotRow({
  slot,
  index,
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

  return (
    <li className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-white/5 px-3 py-1.5 lg:short:min-h-0 lg:short:py-0.5">
      <ColorPicker
        colorId={slot.colorId}
        label={`${label} color`}
        isReadOnly={isFixed || !isActive}
        onChange={onColorChange}
      />
      {isGuest || isLocalPlayer ? (
        <span className="min-w-28 flex-1 truncate text-sm">
          {isGuest ? slot.guestName || 'Guest' : slot.name || 'You'}
        </span>
      ) : (
        <select
          value={slot.type}
          disabled={isReadOnly}
          aria-label={`${label} type`}
          onChange={(event) => onTypeChange(event.target.value as PlayerType)}
          className={`${SELECT_CLASS} min-w-28 flex-1`}
        >
          {(index === 0 || slot.type === 'human') && (
            <option value="human">{index === 0 && !isReadOnly ? 'You' : 'Player'}</option>
          )}
          <option value="ai">Computer</option>
          {index > 0 && <option value="open">Open</option>}
          {index > 0 && <option value="closed">Closed</option>}
        </select>
      )}
      {isActive ? (
        <>
          <RacePicker
            race={slot.faction}
            label={`${label} race`}
            isReadOnly={isFixed && !isLocalPlayer}
            onChange={onRaceChange}
          />
          {/* Keeps its place, so that everything lines up below each other */}
          <select
            value={slot.aiDifficulty}
            disabled={isReadOnly}
            aria-label={`${label} difficulty`}
            onChange={(event) => onDifficultyChange(event.target.value as AIDifficulty)}
            className={`${SELECT_CLASS} w-24 ${slot.type === 'ai' ? '' : 'invisible max-md:hidden'}`}
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
            <option value="insane">Insane</option>
          </select>
          <select
            value={slot.team}
            onChange={(event) => onTeamChange(Number(event.target.value) as TeamNumber)}
            disabled={isFixed}
            aria-label={`${label} team`}
            title="FFA is everyone for themselves"
            className={`${SELECT_CLASS} w-24`}
          >
            {Object.entries(TEAM_COLORS).map(([team, { name }]) => (
              <option key={team} value={team}>
                {name}
              </option>
            ))}
          </select>
        </>
      ) : (
        <span className="flex-3 text-sm text-white/50">{EMPTY_SLOT_NOTES[slot.type]}</span>
      )}
      <button
        onClick={onRemove}
        disabled={!canRemove || isLocalPlayer}
        aria-label={isGuest ? `Kick ${label}` : `Remove ${label}`}
        title={isGuest ? 'Kick player' : 'Remove player'}
        className="-mr-1 p-1 text-white/50 transition-colors hover:text-red-300 disabled:invisible"
      >
        <X className="h-4 w-4" />
      </button>
    </li>
  );
}

interface RacePickerProps {
  race: string;
  label: string;
  isReadOnly: boolean;
  onChange: (race: string) => void;
}

function RacePicker({ race, label, isReadOnly, onChange }: RacePickerProps) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-md bg-black/50 p-0.5">
      {RACES.map(({ id, name, description, icon }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          disabled={isReadOnly}
          aria-pressed={race === id}
          title={description}
          className={`flex h-8 items-center gap-1.5 rounded pl-1 pr-2.5 text-xs transition-colors ${
            race === id
              ? 'bg-(--console-glow)/30 text-white ring-1 ring-(--console-glow)/60'
              : 'text-white/50 enabled:hover:bg-white/10 enabled:hover:text-white disabled:opacity-40'
          }`}
        >
          <GameIcon id={icon} className="h-7 w-7" />
          {name}
        </button>
      ))}
    </div>
  );
}
