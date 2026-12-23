'use client';

import { useEffect, useState } from 'react';
import { GameIcon } from '@/components/ui/GameIcon';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { getRenderStateAdapter } from '@/engine/workers';
import { hexToCSS } from '@/components/game-setup/utils';
import { getColorHex, getLocalPlayerId, useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';

const REFRESH_INTERVAL_MS = 400;

interface Kind {
  id: string;
  members: number[];
}

interface Order {
  id: string;
  /** Of the building that is closest to being done with one of these. */
  producerId: number;
  progress: number;
  count: number;
}

interface Overview {
  army: Kind[];
  orders: Order[];
}

const NOTHING: Overview = { army: [], orders: [] };

function readOverview(): Overview {
  const playerId = getLocalPlayerId();
  const world = getRenderStateAdapter();
  const army = new Map<string, number[]>();
  const orders = new Map<string, Order>();
  const add = (id: string, producerId: number, progress: number): void => {
    const known = orders.get(id);
    if (!known) orders.set(id, { id, producerId, progress, count: 1 });
    else {
      known.count++;
      if (progress > known.progress) Object.assign(known, { producerId, progress });
    }
  };

  for (const entity of world.getEntitiesWith('Selectable')) {
    if (entity.get<{ playerId: string }>('Selectable')?.playerId !== playerId) continue;
    const unit = entity.get<{ unitId: string; isWorker: boolean }>('Unit');
    if (unit) {
      const members = army.get(unit.unitId);
      if (members) members.push(entity.id);
      else army.set(unit.unitId, [entity.id]);
    }
    const building = entity.get<{
      buildingId: string;
      state: string;
      buildProgress: number;
      productionQueue: { id: string; progress: number }[];
    }>('Building');
    if (!building) continue;
    if (building.state === 'constructing') {
      add(building.buildingId, entity.id, building.buildProgress);
    } else if (building.productionQueue.length > 0) {
      const [{ id, progress }] = building.productionQueue;
      add(id, entity.id, progress);
    }
  }
  const worth = (id: string): number => {
    const { mineralCost = 0, plasmaCost = 0, isWorker } = UNIT_DEFINITIONS[id] ?? {};
    return isWorker ? Infinity : mineralCost + plasmaCost * 1.5;
  };
  return {
    army: [...army]
      .map(([id, members]) => ({ id, members }))
      .sort((a, b) => worth(b.id) - worth(a.id)),
    orders: [...orders.values()].sort((a, b) => b.progress - a.progress),
  };
}

const getName = (id: string): string =>
  (UNIT_DEFINITIONS[id] ?? BUILDING_DEFINITIONS[id] ?? RESEARCH_DEFINITIONS[id])?.name ?? id;

/** With nothing selected, the console shows who there is and what is on its way. */
export function ArmyOverview() {
  const isSpectator = useGameSetupStore((state) => state.isSpectator());
  return isSpectator ? <Standings /> : <OwnForces />;
}

interface Standing {
  workers: number;
  buildings: number;
  /** What the army is worth. */
  value: number;
  army: Kind[];
}

function readStandings(): Map<string, Standing> {
  const standings = new Map<string, Standing>();
  for (const entity of getRenderStateAdapter().getEntitiesWith('Selectable')) {
    const { playerId } = entity.get<{ playerId: string }>('Selectable')!;
    let standing = standings.get(playerId);
    if (!standing) {
      standing = { workers: 0, buildings: 0, value: 0, army: [] };
      standings.set(playerId, standing);
    }
    const unit = entity.get<{ unitId: string; isWorker: boolean }>('Unit');
    if (!unit) standing.buildings++;
    else if (unit.isWorker) standing.workers++;
    else {
      const { mineralCost = 0, plasmaCost = 0 } = UNIT_DEFINITIONS[unit.unitId] ?? {};
      standing.value += mineralCost + plasmaCost;
      const kind = standing.army.find(({ id }) => id === unit.unitId);
      if (kind) kind.members.push(entity.id);
      else standing.army.push({ id: unit.unitId, members: [entity.id] });
    }
  }
  return standings;
}

/** For whoever watches: how everybody is doing, side by side. */
function Standings() {
  const slots = useGameSetupStore((state) => state.playerSlots);
  const [standings, setStandings] = useState<ReadonlyMap<string, Standing>>(new Map());
  useEffect(() => {
    const refresh = (): void => setStandings(readStandings());
    refresh();
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  const players = slots.filter(({ type }) => type === 'human' || type === 'ai');
  const best = Math.max(1, ...[...standings.values()].map(({ value }) => value));
  return (
    <ul
      className={`grid h-full content-center gap-x-8 gap-y-1 px-8 ${players.length > 3 ? 'grid-cols-2' : ''}`}
    >
      {players.map(({ id, name, colorId }) => {
        const { workers, buildings, value, army } = standings.get(id) ?? EMPTY_STANDING;
        return (
          <li key={id} className="flex h-[27px] items-center gap-3 text-[13px]">
            <span
              className="h-3 w-3 shrink-0 rounded-full"
              style={{ background: hexToCSS(getColorHex(colorId)) }}
            />
            <span className="w-24 truncate text-white">{name}</span>
            <span className="console-bar h-[9px] w-40 shrink-0" title={`Army worth ${value}`}>
              <span
                className="block"
                style={{
                  width: `${(value / best) * 100}%`,
                  background: hexToCSS(getColorHex(colorId)),
                }}
              />
            </span>
            <span className="w-12 font-mono text-white/80">{value}</span>
            <span className="w-24 text-white/60">{workers} workers</span>
            <span className="w-24 whitespace-nowrap text-white/60">{buildings} buildings</span>
            {players.length < 4 && (
              <span className="flex gap-1 overflow-hidden">
                {army.map(({ id: unitId, members }) => (
                  <span key={unitId} title={getName(unitId)} className="flex items-center gap-0.5">
                    <GameIcon id={unitId} className="h-6 w-6" />
                    <span className="font-mono text-[11px] text-white/80">{members.length}</span>
                  </span>
                ))}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const EMPTY_STANDING: Standing = { workers: 0, buildings: 0, value: 0, army: [] };

function OwnForces() {
  const [{ army, orders }, setOverview] = useState(NOTHING);
  useEffect(() => {
    const refresh = (): void => setOverview(readOverview());
    refresh();
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  const { selectUnits } = useGameStore.getState();
  return (
    <div className="flex h-full items-start gap-5 pl-9 pr-6 py-1">
      <section aria-label="Forces" className="min-w-0 flex-1">
        <h3 className="console-heading">Forces</h3>
        <div className="flex h-[98px] flex-wrap content-start gap-1 overflow-hidden">
          {army.map(({ id, members }) => (
            <button
              key={id}
              title={`Select every ${getName(id)}`}
              onClick={() => selectUnits(members)}
              className="console-slot relative flex h-[47px] shrink-0 items-center gap-1 pl-1 pr-2.5"
            >
              <GameIcon id={id} className="h-10 w-10" />
              <span className="font-mono text-[15px] font-semibold leading-none text-white">
                {members.length}
              </span>
            </button>
          ))}
        </div>
      </section>
      {orders.length > 0 && (
        <section aria-label="In production" className="shrink-0 border-l border-white/10 pl-5">
          <h3 className="console-heading">In production</h3>
          <div className="grid h-[98px] grid-flow-col grid-rows-2 content-start gap-1">
            {orders.slice(0, 12).map(({ id, producerId, progress, count }) => (
              <button
                key={id}
                title={getName(id)}
                onClick={() => selectUnits([producerId])}
                className="console-slot relative flex h-[47px] w-[52px] items-center justify-center"
              >
                <GameIcon id={id} className="mb-1 h-9 w-9" />
                {count > 1 && (
                  <span className="absolute right-1 top-0.5 font-mono text-[11px] text-white">
                    {count}
                  </span>
                )}
                <span className="console-bar absolute inset-x-1 bottom-1 h-[5px]">
                  <span
                    className="block"
                    style={{ width: `${progress * 100}%`, background: 'var(--console-glow)' }}
                  />
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
