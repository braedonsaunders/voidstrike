'use client';

import { useEffect, useState } from 'react';
import { GameIcon } from '@/components/ui/GameIcon';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { getRenderStateAdapter } from '@/engine/workers';
import { getLocalPlayerId } from '@/store/gameSetupStore';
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
  const [{ army, orders }, setOverview] = useState(NOTHING);
  useEffect(() => {
    const refresh = (): void => setOverview(readOverview());
    refresh();
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  const { selectUnits } = useGameStore.getState();
  return (
    <div className="flex h-full items-center gap-5 px-8">
      <section aria-label="Forces" className="min-w-0 flex-1">
        <h3 className="console-heading">Forces</h3>
        <div className="flex h-[62px] gap-1.5 overflow-hidden">
          {army.map(({ id, members }) => (
            <button
              key={id}
              title={`Select every ${getName(id)}`}
              onClick={() => selectUnits(members)}
              className="console-slot relative flex h-[62px] w-[56px] shrink-0 flex-col items-center justify-center"
            >
              <GameIcon id={id} className="h-10 w-10" />
              <span className="font-mono text-[12px] leading-none text-white/85">
                {members.length}
              </span>
            </button>
          ))}
        </div>
      </section>
      {orders.length > 0 && (
        <section aria-label="In production" className="shrink-0 border-l border-white/10 pl-5">
          <h3 className="console-heading">In production</h3>
          <div className="flex h-[62px] gap-1.5">
            {orders.slice(0, 7).map(({ id, producerId, progress, count }) => (
              <button
                key={id}
                title={getName(id)}
                onClick={() => selectUnits([producerId])}
                className="console-slot relative flex h-[62px] w-[56px] flex-col items-center justify-center"
              >
                <GameIcon id={id} className="mb-1 h-10 w-10" />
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
