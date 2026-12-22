'use client';

import { House, Pickaxe, Swords } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getRenderStateAdapter } from '@/engine/workers';
import {
  TEAM_COLORS,
  getPlayerColor,
  useGameSetupStore,
  type PlayerSlot,
  type TeamNumber,
} from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';

const REFRESH_INTERVAL_MS = 1000;

interface Forces {
  workers: number;
  army: number;
  buildings: number;
}

function countForces(): Map<string, Forces> {
  const forces = new Map<string, Forces>();
  const world = getRenderStateAdapter();
  const of = (playerId: string): Forces => {
    const known = forces.get(playerId) ?? { workers: 0, army: 0, buildings: 0 };
    forces.set(playerId, known);
    return known;
  };
  for (const entity of world.getEntitiesWith('Unit', 'Selectable')) {
    const owner = of(entity.get<{ playerId: string }>('Selectable')!.playerId);
    if (entity.get<{ isWorker: boolean }>('Unit')!.isWorker) owner.workers++;
    else owner.army++;
  }
  for (const entity of world.getEntitiesWith('Building', 'Selectable')) {
    of(entity.get<{ playerId: string }>('Selectable')!.playerId).buildings++;
  }
  return forces;
}

/** Who is still in the match. Spectators also see how large everyone's forces are. */
export function PlayerStatusPanel() {
  const playerSlots = useGameSetupStore((state) => state.playerSlots);
  const isSpectator = useGameSetupStore((state) => state.isSpectator());
  const eliminatedPlayers = useGameStore((state) => state.eliminatedPlayers);
  const [forces, setForces] = useState<ReadonlyMap<string, Forces>>(new Map());

  useEffect(() => {
    // Players only know what they can see, so counts would be misleading for them
    if (!isSpectator) return;
    const interval = setInterval(() => setForces(countForces()), REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isSpectator]);

  const players = playerSlots.filter(({ type }) => type === 'human' || type === 'ai');
  const teams = [...new Set(players.map(({ team }) => team))].sort((a, b) => a - b);
  const hasTeams = teams.some((team) => team !== 0);

  return (
    <section className="rounded-sm bg-black/60 px-3 py-2 text-xs">
      <h2 className="mb-1 text-[11px] uppercase tracking-wider text-void-300">Players</h2>
      {teams.map((team) => (
        <div key={team} className="mb-1 space-y-1">
          {hasTeams && <TeamName team={team} />}
          {players
            .filter((player) => player.team === team)
            .map((player) => (
              <PlayerRow
                key={player.id}
                player={player}
                isEliminated={eliminatedPlayers.includes(player.id)}
                forces={isSpectator ? forces.get(player.id) : undefined}
              />
            ))}
        </div>
      ))}
    </section>
  );
}

function TeamName({ team }: { team: TeamNumber }) {
  const { name, color } = TEAM_COLORS[team];
  return (
    <h3 className="text-[11px] uppercase tracking-wider" style={{ color }}>
      {name}
    </h3>
  );
}

function PlayerRow({
  player,
  isEliminated,
  forces,
}: {
  player: PlayerSlot;
  isEliminated: boolean;
  forces: Forces | undefined;
}) {
  const color = `#${getPlayerColor(player.id).toString(16).padStart(6, '0')}`;
  return (
    <div className={`flex items-center gap-2 ${isEliminated ? 'opacity-50' : ''}`}>
      <span className="h-2 w-2 rounded-xs" style={{ backgroundColor: color }} />
      <span className={`min-w-16 truncate text-white ${isEliminated ? 'line-through' : ''}`}>
        {player.name}
      </span>
      {isEliminated ? (
        <span className="text-[11px] text-red-400">Defeated</span>
      ) : (
        forces && (
          <span className="flex gap-2 text-void-200">
            <span title="Workers" className="flex items-center gap-1">
              <Pickaxe className="h-3 w-3" /> {forces.workers}
            </span>
            <span title="Army" className="flex items-center gap-1">
              <Swords className="h-3 w-3" /> {forces.army}
            </span>
            <span title="Buildings" className="flex items-center gap-1">
              <House className="h-3 w-3" /> {forces.buildings}
            </span>
          </span>
        )
      )}
    </div>
  );
}
