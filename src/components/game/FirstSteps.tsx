'use client';

import { Check, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { playInterfaceSound } from '@/audio/interfaceSounds';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getFirstSteps, OPENINGS } from '@/data/firstSteps';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { GameCommand } from '@/engine/core/GameCommand';
import { getWorkerBridge, RenderStateWorldAdapter } from '@/engine/workers';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useUIStore } from '@/store/uiStore';
import { useConsoleRace } from './console/useConsoleRace';

const CHECK_MS = 500;
/** How long a finished step stays, for the pleasure of seeing it ticked off. */
const PRAISE_MS = 1600;
const FAREWELL_MS = 6000;
const FAREWELL = {
  title: 'Well done',
  how: 'You know everything that matters. The rest is in the menu, under Controls and Tech tree. Good luck!',
};
/** Sending one scout is not an attack yet. */
const SMALLEST_ARMY = 4;

const getName = (id: string): string =>
  UNIT_DEFINITIONS[id]?.name ?? BUILDING_DEFINITIONS[id]?.name ?? id;

function countOwn(playerId: string): Map<string, number> {
  const counts = new Map<string, number>();
  const world = RenderStateWorldAdapter.getInstance();
  for (const kind of ['Unit', 'Building']) {
    for (const entity of world.getEntitiesWith(kind)) {
      if (entity.get<{ playerId: string }>('Selectable')?.playerId !== playerId) continue;
      const { unitId, buildingId } = entity.get<{ unitId?: string; buildingId?: string }>(kind)!;
      const id = unitId ?? buildingId!;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** One task at a time for whoever plays for the first time. Gone for good once all are done. */
export function FirstSteps() {
  const race = useConsoleRace();
  const playerId = useGameSetupStore((state) => state.localPlayerId);
  const finish = useUIStore((state) => state.setShowFirstSteps);
  const steps = useMemo(() => getFirstSteps(race, getName), [race]);
  const [done, setDone] = useState<readonly boolean[]>(() => steps.map(() => false));
  const [current, setCurrent] = useState(0);
  const hasAttacked = useRef(false);
  const hasTakenControl = useRef(false);

  useEffect(() => {
    if (!playerId) return;
    const startingWorkers = countOwn(playerId).get(OPENINGS[race].worker) ?? 0;
    const eventBus = getWorkerBridge()?.eventBus;
    const stopEntering = eventBus?.on('pilot:enter', () => {
      hasTakenControl.current = true;
    });
    const unsubscribe = eventBus?.on<GameCommand>('command:issued', ({ type, entityIds = [] }) => {
      const isAttack = type === 'ATTACK_MOVE' || type === 'ATTACK';
      if (isAttack && entityIds.length >= SMALLEST_ARMY) hasAttacked.current = true;
    });
    const timer = window.setInterval(() => {
      const progress = {
        counts: countOwn(playerId),
        startingWorkers,
        hasAttacked: hasAttacked.current,
        hasTakenControl: hasTakenControl.current,
      };
      // What was done once stays done, even if it is destroyed
      setDone((before) => {
        const after = steps.map((step, i) => before[i] || step.isDone(progress));
        return after.every((isDone, i) => isDone === before[i]) ? before : after;
      });
    }, CHECK_MS);
    return () => {
      window.clearInterval(timer);
      unsubscribe?.();
      stopEntering?.();
    };
  }, [playerId, race, steps]);

  const isFarewell = current === steps.length;
  const isDone = isFarewell || done[current];
  useEffect(() => {
    if (isFarewell) {
      const timer = window.setTimeout(() => finish(false), FAREWELL_MS);
      return () => window.clearTimeout(timer);
    }
    if (!isDone) return;
    playInterfaceSound('group', 0.6);
    const timer = window.setTimeout(() => {
      const next = done.indexOf(false);
      setCurrent(next === -1 ? steps.length : next);
    }, PRAISE_MS);
    return () => window.clearTimeout(timer);
  }, [isDone, isFarewell, done, steps, finish]);

  if (!playerId) return null;
  const { title, how } = isFarewell ? FAREWELL : steps[current];
  return (
    <section aria-label="First steps" className="first-steps setup-panel" key={current}>
      <header className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] opacity-70">
        <span>
          First steps {Math.min(current + 1, steps.length)} / {steps.length}
        </span>
        <button
          onClick={() => finish(false)}
          aria-label="Do not show first steps"
          title="Do not show again"
          className="-mr-1 rounded-sm p-1 hover:bg-white/10"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </header>
      <h2 className="mt-1 flex items-center gap-2 font-display text-[15px] font-semibold">
        <span className="first-steps-mark" data-done={isDone}>
          {isDone && <Check className="h-3 w-3" strokeWidth={4} />}
        </span>
        {title}
      </h2>
      <p className="mt-1.5 text-[13px] leading-snug opacity-80">{how}</p>
    </section>
  );
}
