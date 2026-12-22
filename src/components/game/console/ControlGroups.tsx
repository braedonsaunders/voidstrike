'use client';

import { useEffect, useState } from 'react';
import { GameIcon } from '@/components/ui/GameIcon';
import { getRenderStateAdapter } from '@/engine/workers';
import { useGameStore } from '@/store/gameStore';

const REFRESH_INTERVAL_MS = 500;
/** In the order of the keys. */
const KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

interface Group {
  key: number;
  members: number[];
  /** What most of its members are. */
  leader: string;
}

function readGroups(groups: ReadonlyMap<number, number[]>): Group[] {
  const world = getRenderStateAdapter();
  return KEYS.flatMap((key) => {
    const types = new Map<string, number>();
    const members = (groups.get(key) ?? []).filter((id) => {
      const entity = world.getEntity(id);
      const type =
        entity?.get<{ unitId: string }>('Unit')?.unitId ??
        entity?.get<{ buildingId: string }>('Building')?.buildingId;
      if (type) types.set(type, (types.get(type) ?? 0) + 1);
      return type !== undefined;
    });
    const [leader] = [...types].sort((a, b) => b[1] - a[1])[0] ?? [];
    return leader ? [{ key, members, leader }] : [];
  });
}

/** Tabs on top of the console, one for each group the player put on a number key. */
export function ControlGroups() {
  const controlGroups = useGameStore((state) => state.controlGroups);
  const selected = useGameStore((state) => state.selectedUnits);
  const [groups, setGroups] = useState<Group[]>([]);

  useEffect(() => {
    const refresh = (): void => setGroups(readGroups(controlGroups));
    refresh();
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [controlGroups]);

  if (groups.length === 0) return null;
  return (
    <div className="absolute left-[372px] top-[104px] flex gap-1">
      {groups.map(({ key, members, leader }) => {
        const isSelected =
          selected.length === members.length && members.every((id) => selected.includes(id));
        return (
          <button
            key={key}
            onClick={() => useGameStore.getState().selectUnits(members)}
            aria-pressed={isSelected}
            aria-label={`Group ${key}, ${members.length} selected units`}
            className="console-tab pointer-events-auto flex h-[38px] items-center gap-1 px-2"
          >
            <span className="font-display text-[11px] opacity-70">{key}</span>
            <GameIcon id={leader} className="h-7 w-7" />
            <span className="font-mono text-[12px]">{members.length}</span>
          </button>
        );
      })}
    </div>
  );
}
