'use client';

import { GameIcon } from '@/components/ui/GameIcon';
import { memo, useEffect, useState } from 'react';
import { DefinitionRegistry } from '@/engine/definitions/DefinitionRegistry';
import { getModelRadius } from '@/data/models';
import { DEFAULT_RACE, RACES } from '@/data/races';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { getRenderStateAdapter, getWorkerBridge } from '@/engine/workers';
import { getPlayerColor, useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import { getPilotedId, usePilotStore } from '@/store/pilotStore';
import { Game } from '@/engine/core/Game';

const TEAMS = ['player1', 'player2'] as const;
type Team = (typeof TEAMS)[number];

const QUANTITIES = [1, 5, 10, 20] as const;
const SUMMARY_INTERVAL_MS = 300;
const ORDER_INTERVAL_MS = 1000;

interface ArmySummary {
  count: number;
  supply: number;
}

const EMPTY_ARMY: ArmySummary = { count: 0, supply: 0 };

const teamColor = (team: Team): string => `#${getPlayerColor(team).toString(16).padStart(6, '0')}`;

function getUnitIds(team?: Team): number[] {
  return getRenderStateAdapter()
    .getEntitiesWith('Unit')
    .filter((entity) => !team || entity.get<{ playerId: string }>('Unit')?.playerId === team)
    .map(({ id }) => id);
}

function summarizeArmies(): Record<Team, ArmySummary> {
  const armies = { player1: { ...EMPTY_ARMY }, player2: { ...EMPTY_ARMY } };
  for (const entity of getRenderStateAdapter().getEntitiesWith('Unit')) {
    const unit = entity.get<{ playerId: string; supplyCost: number; state: string }>('Unit');
    const army = armies[unit?.playerId as Team];
    if (!unit || !army || unit.state === 'dead') continue;
    army.count++;
    army.supply += unit.supplyCost;
  }
  return armies;
}

/** Place a square of units centered on a point. */
function spawnGroup(unitType: string, team: Team, count: number, x: number, y: number): void {
  const bridge = getWorkerBridge();
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const spacing = Math.max(0.6, getModelRadius(unitType)) * 2 + 0.5;
  bridge?.eventBus.emit('simulator:placed', { unitType });
  for (let i = 0; i < count; i++) {
    bridge?.spawnUnit(
      unitType,
      x + ((i % columns) - (columns - 1) / 2) * spacing,
      y + (Math.floor(i / columns) - (rows - 1) / 2) * spacing,
      team
    );
  }
}

interface Fighter {
  id: number;
  x: number;
  y: number;
  unit: {
    playerId: string;
    state: string;
    isFlying: boolean;
    canAttackAir: boolean;
    canAttackGround: boolean;
  };
}

/** Send everyone who is standing around at the nearest enemy they can hurt. */
function orderAttack(teams: readonly Team[]): void {
  const fighters = getRenderStateAdapter()
    .getEntitiesWith('Unit')
    .flatMap((entity): Fighter[] => {
      const unit = entity.get<Fighter['unit']>('Unit');
      const position = entity.get<{ x: number; y: number }>('Transform');
      if (!unit || !position || unit.state === 'dead') return [];
      return [{ id: entity.id, x: position.x, y: position.y, unit }];
    });

  const steered = getPilotedId();
  const { isLeading } = usePilotStore.getState();

  for (const team of teams) {
    // They follow whoever is out there with them, and wait for a word
    if (isLeading && fighters.some(({ id, unit }) => id === steered && unit.playerId === team)) {
      continue;
    }
    const squads = new Map<Fighter, number[]>();
    for (const { id, x, y, unit } of fighters) {
      // An order would take the unit out of the hands of whoever steers it
      if (id === steered || unit.playerId !== team || unit.state !== 'idle') continue;
      let nearest: Fighter | null = null;
      let nearestDistance = Infinity;
      for (const enemy of fighters) {
        if (enemy.unit.playerId === team) continue;
        if (!(enemy.unit.isFlying ? unit.canAttackAir : unit.canAttackGround)) continue;
        const distance = Math.hypot(enemy.x - x, enemy.y - y);
        if (distance >= nearestDistance) continue;
        nearest = enemy;
        nearestDistance = distance;
      }
      if (nearest) squads.set(nearest, [...(squads.get(nearest) ?? []), id]);
    }
    for (const [target, entityIds] of squads) {
      getWorkerBridge()?.issueQuietly({
        tick: 0,
        playerId: team,
        type: 'ATTACK_MOVE',
        entityIds,
        targetPosition: { x: target.x, y: target.y },
      });
    }
  }
}

/** Orders and selection apply to whichever team is being controlled. */
function takeControl(team: Team): void {
  useGameSetupStore.getState().setLocalPlayerId(team);
  useGameStore.getState().selectUnits(getUnitIds(team));
}

export const BattleSimulatorPanel = memo(function BattleSimulatorPanel() {
  const unitType = useGameStore((state) => state.simulatorUnit);
  const setUnitType = useGameStore((state) => state.setSimulatorUnit);
  const isPaused = useGameStore((state) => state.isPaused);
  const isPiloting = usePilotStore(({ phase }) => phase !== 'off' && phase !== 'leaving');
  const [team, setTeam] = useState<Team>('player1');
  const [race, setRace] = useState(DEFAULT_RACE);
  const [quantity, setQuantity] = useState<number>(5);
  const [isFighting, setIsFighting] = useState(false);
  const [commandedTeam, setCommandedTeam] = useState<Team | null>(null);
  const [armies, setArmies] = useState(() => ({ player1: EMPTY_ARMY, player2: EMPTY_ARMY }));

  useEffect(() => {
    const interval = setInterval(() => setArmies(summarizeArmies()), SUMMARY_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!unitType) return;
    // Mouse input is published on the main-thread game's bus
    return Game.getInstanceSync()?.eventBus.on<{ worldX: number; worldY: number }>(
      'simulator:spawn',
      ({ worldX, worldY }) => spawnGroup(unitType, team, quantity, worldX, worldY)
    );
  }, [unitType, team, quantity]);

  useEffect(() => {
    if (!isFighting || isPaused) return;
    const order = (): void => orderAttack(TEAMS.filter((id) => id !== commandedTeam));
    order();
    const interval = setInterval(order, ORDER_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isFighting, isPaused, commandedTeam]);

  const fight = (): void => {
    setUnitType(null);
    setIsFighting(true);
    useGameStore.setState({ isPaused: false });
  };

  const clear = (): void => {
    setIsFighting(false);
    useGameStore.getState().selectUnits([]);
    const bridge = getWorkerBridge();
    for (const id of getUnitIds()) bridge?.destroyEntity(id);
  };

  const units = Object.values(DefinitionRegistry.getAllUnits()).filter(
    ({ isWorker, faction }) => !isWorker && faction === race
  );
  const canFight = armies.player1.count > 0 && armies.player2.count > 0;

  return (
    <div
      data-race={race}
      // Only hidden from somebody in first person, or both armies would stop fighting
      className={`race-theme setup-panel pointer-events-auto !absolute left-2 top-14 ${isPiloting ? 'hidden' : 'flex'} max-h-[calc(74vh-4.5rem)] w-72 flex-col`}
    >
      <div className="px-3 py-2 border-b border-(--console-edge) flex items-center justify-between">
        <h3 className="console-readout font-display text-sm font-semibold">Battle Simulator</h3>
        <div className="flex gap-1">
          <button
            onClick={() => useGameStore.getState().togglePause()}
            className={`px-2 py-1 text-xs rounded transition-colors text-white ${
              isPaused ? 'bg-green-700 hover:bg-green-600' : 'bg-yellow-700 hover:bg-yellow-600'
            }`}
          >
            {isPaused ? 'Play' : 'Pause'}
          </button>
          <button
            onClick={clear}
            className="px-2 py-1 text-xs bg-red-700 hover:bg-red-600 text-white rounded-sm transition-colors"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="px-3 py-2 border-b border-(--console-edge) grid grid-cols-2 gap-2">
        {TEAMS.map((id, index) => (
          <button
            key={id}
            onClick={() => setTeam(id)}
            aria-pressed={team === id}
            className={`px-2 py-1.5 rounded text-xs text-white text-left border-l-4 bg-black/40 transition-all ${
              team === id ? 'ring-1 ring-white' : 'opacity-60 hover:opacity-90'
            }`}
            style={{ borderLeftColor: teamColor(id) }}
          >
            <div className="font-medium">Team {index + 1}</div>
            <div className="text-[11px] text-void-300">
              {armies[id].count} units, {armies[id].supply} supply
            </div>
          </button>
        ))}
        <button
          onClick={fight}
          disabled={!canFight}
          className="menu-button menu-button-primary col-span-2 !justify-center font-semibold disabled:cursor-not-allowed disabled:opacity-40"
        >
          Fight
        </button>
        <button
          onClick={() => {
            setUnitType(null);
            setCommandedTeam(commandedTeam === team ? null : team);
            if (commandedTeam !== team) takeControl(team);
          }}
          className="menu-button col-span-2 !justify-center !py-1.5 !text-[12px]"
        >
          {commandedTeam === team ? 'Let this team fight on its own' : 'Command this team yourself'}
        </button>
      </div>

      <div className="px-3 py-2 border-b border-(--console-edge) flex items-center gap-1">
        <span className="text-void-400 text-xs mr-1">Place</span>
        {QUANTITIES.map((count) => (
          <button
            key={count}
            onClick={() => setQuantity(count)}
            aria-pressed={quantity === count}
            className={`flex-1 px-2 py-1 rounded text-xs transition-all ${
              quantity === count
                ? 'bg-(--console-glow)/30 text-white ring-1 ring-(--console-glow)/60'
                : 'bg-black/40 text-white/60 hover:bg-white/15 hover:text-white'
            }`}
          >
            {count}
          </button>
        ))}
      </div>

      <div className="px-3 pt-2 flex gap-1" role="group" aria-label="Race">
        {RACES.map(({ id, name }) => (
          <button
            key={id}
            onClick={() => setRace(id)}
            aria-pressed={race === id}
            className={`flex-1 px-1 py-1 rounded text-xs transition-all ${
              race === id
                ? 'bg-(--console-glow)/30 text-white ring-1 ring-(--console-glow)/60'
                : 'bg-black/40 text-white/60 hover:bg-white/15 hover:text-white'
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="px-2 py-2 overflow-y-auto min-h-0 grid grid-cols-2 gap-1">
        {units.map(({ id, name, isFlying, isNaval, maxHealth }) => (
          <button
            key={id}
            onClick={() => setUnitType(unitType === id ? null : id)}
            aria-pressed={unitType === id}
            className={`flex items-center gap-1.5 rounded p-1 text-left text-xs transition-all ${
              unitType === id
                ? 'bg-(--console-glow)/30 text-white ring-1 ring-(--console-glow)'
                : 'bg-black/40 text-white/75 hover:bg-white/15 hover:text-white'
            }`}
          >
            <GameIcon id={id} className="h-9 w-9 shrink-0" />
            <div className="min-w-0">
              <div className="truncate font-medium">{name}</div>
              <div className="text-[11px] text-void-400">
                {isFlying ? 'Air' : isNaval ? 'Naval' : 'Ground'}, {maxHealth} HP
              </div>
            </div>
          </button>
        ))}
      </div>

      <div className="px-3 py-2 border-t border-(--console-edge) text-void-400 text-[11px]">
        {unitType
          ? `Click the map to place ${quantity} ${UNIT_DEFINITIONS[unitType]?.name} for Team ${TEAMS.indexOf(team) + 1}, Esc to stop`
          : canFight
            ? 'Select any unit on the map and press Enter to fight as it'
            : 'Pick a unit, place it for each team, then start the fight'}
      </div>
    </div>
  );
});
