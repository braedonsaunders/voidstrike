'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getWorkerBridge } from '@/engine/workers';
import { isBattleSimulatorMode, isLocalPlayer, isSpectatorMode } from '@/store/gameSetupStore';
import { isPiloting, usePilotStore } from '@/store/pilotStore';

type Tone = 'danger' | 'warning' | 'success' | 'info';

interface Announcement {
  id: number;
  text: string;
  tone: Tone;
  milliseconds: number;
}

interface PlayerEvent {
  playerId?: string;
}

const COUNTDOWN = ['3', '2', '1', 'GO'];
const MAX_ANNOUNCEMENTS = 4;

const TONES: Record<Tone, string> = {
  danger: 'text-red-300 from-red-950/0 via-red-950/80 border-red-500/70',
  warning: 'text-amber-200 from-amber-950/0 via-amber-950/80 border-amber-400/70',
  success: 'text-emerald-200 from-emerald-950/0 via-emerald-950/80 border-emerald-400/70',
  info: 'text-cyan-200 from-cyan-950/0 via-cyan-950/80 border-cyan-400/70',
};

/** Counts down to the start of the match and announces what the player has to know. */
export const MatchAnnouncements = memo(function MatchAnnouncements() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [countdown, setCountdown] = useState<string | null>(null);
  const nextId = useRef(0);

  useEffect(() => {
    const bridge = getWorkerBridge();
    if (!bridge) return;
    const { eventBus } = bridge;
    const timers: number[] = [];
    const unsubscribers: (() => void)[] = [];

    const announce = (text: string, tone: Tone, milliseconds: number): void => {
      const id = nextId.current++;
      setAnnouncements((current) => {
        // Saying the same thing twice helps nobody, and neither does a wall of text
        const isKnown = current.some((announcement) => announcement.text === text);
        if (isKnown || current.length >= MAX_ANNOUNCEMENTS) return current;
        return [...current, { id, text, tone, milliseconds }];
      });
      timers.push(
        window.setTimeout(
          () => setAnnouncements((current) => current.filter((entry) => entry.id !== id)),
          milliseconds
        )
      );
    };
    /** Announces something about the player's own side. */
    const on = <T extends PlayerEvent>(
      event: string,
      tone: Tone,
      milliseconds: number,
      describe: (data: T) => string | null
    ): void => {
      unsubscribers.push(
        eventBus.on<T>(event, (data) => {
          if (isSpectatorMode() || (data?.playerId && !isLocalPlayer(data.playerId))) return;
          const text = describe(data);
          if (text !== null) announce(text, tone, milliseconds);
        })
      );
    };

    on<PlayerEvent & { isBuilding?: boolean }>('alert:underAttack', 'danger', 3000, (data) => {
      // Whoever is out there with them has noticed
      if (!data.isBuilding && (isPiloting() || isBattleSimulatorMode())) return null;
      return data.isBuilding ? 'Your base is under attack' : 'Your forces are under attack';
    });
    on<PlayerEvent & { unitName: string }>(
      'production:complete',
      'success',
      2000,
      ({ unitName }) => `${unitName} ready`
    );
    on<PlayerEvent & { researchName: string }>(
      'research:complete',
      'info',
      3000,
      ({ researchName }) => `Research complete: ${researchName}`
    );
    on<PlayerEvent & { buildingType: string }>(
      'building:complete',
      'success',
      2000,
      ({ buildingType }) => `${BUILDING_DEFINITIONS[buildingType]?.name ?? 'Building'} complete`
    );
    on('warning:lowMinerals', 'warning', 1500, () => 'Not enough minerals');
    on('warning:lowPlasma', 'warning', 1500, () => 'Not enough plasma');
    on('warning:supplyBlocked', 'warning', 2000, () => 'Not enough supply');
    on<PlayerEvent & { message: string }>('ui:error', 'warning', 2000, ({ message }) =>
      // Whoever steers a unit reads it on their own display
      isPiloting() ? null : message
    );
    unsubscribers.push(
      eventBus.on('ability:nuke_incoming', () =>
        announce('Nuclear launch detected', 'danger', 5000)
      ),
      eventBus.on<{ abilityName: string }>('ability:major', ({ abilityName }) =>
        announce(abilityName, 'info', 2000)
      ),
      eventBus.on('game:countdown', () => {
        COUNTDOWN.forEach((step, index) => {
          timers.push(
            window.setTimeout(() => {
              setCountdown(step);
              // The simulator waits for the player to set up both sides
              const isStart = index === COUNTDOWN.length - 1;
              if (isStart && !isBattleSimulatorMode()) bridge.start();
            }, index * 1000)
          );
        });
        timers.push(window.setTimeout(() => setCountdown(null), COUNTDOWN.length * 1000));
      })
    );

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);

  const isInPilotView = usePilotStore(({ phase }) => phase !== 'off');

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <div
        role="status"
        className={`absolute inset-x-0 flex flex-col items-center gap-2 ${
          isInPilotView ? 'top-32 scale-75' : 'top-16'
        }`}
      >
        {announcements.map(({ id, text, tone, milliseconds }) => (
          <p
            key={id}
            className={`announcement min-w-96 border-b bg-linear-to-r to-transparent px-16 py-1.5 text-center font-display text-lg tracking-wide drop-shadow-lg ${TONES[tone]}`}
            style={{ animationDuration: `${milliseconds}ms` }}
          >
            {text}
          </p>
        ))}
      </div>
      {countdown && (
        <div key={countdown} className="absolute inset-0 flex items-center justify-center">
          <span className="countdown-ring absolute h-56 w-56 rounded-full border-2 border-white/40" />
          <span className="countdown-step font-display text-9xl font-bold text-white drop-shadow-[0_0_30px_rgba(132,61,255,0.9)]">
            {countdown}
          </span>
        </div>
      )}
    </div>
  );
});
