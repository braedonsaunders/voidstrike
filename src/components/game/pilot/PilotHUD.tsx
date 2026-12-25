'use client';

import './pilot.css';
import { Crosshair, Eye, Footprints, Swords, Users } from 'lucide-react';
import { memo, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { GameIcon } from '@/components/ui/GameIcon';
import { isSpectatorMode } from '@/store/gameSetupStore';
import {
  pilotReadout,
  usePilotStore,
  type PilotAbility,
  type PilotStatus,
  type PilotTarget,
} from '@/store/pilotStore';
import { Minimap } from '../Minimap';
import { Dashboard } from './Dashboard';
import { PilotCompass } from './PilotCompass';
import { PilotReticle } from './PilotReticle';
import { VisorFrame } from './VisorFrame';

/** The display follows the head a little late. In pixels per pixel per second of the mouse. */
const SWAY = 0.011;
const MOST_SWAY = 16;
const LOW_HEALTH = 0.35;

function Key({ children }: { children: ReactNode }) {
  return <kbd className="pilot-key">{children}</kbd>;
}

/** Cut into pieces, so that one can tell at a glance how much is left. */
function Gauge({
  value,
  max,
  className,
  pieces = 10,
}: {
  value: number;
  max: number;
  className: string;
  pieces?: number;
}) {
  const share = max > 0 ? value / max : 0;
  return (
    <div className={`pilot-gauge ${className}`}>
      {Array.from({ length: pieces }, (_, i) => (
        <span key={i}>
          <i style={{ transform: `scaleX(${Math.min(1, Math.max(0, share * pieces - i))})` }} />
        </span>
      ))}
    </div>
  );
}

function Vitals({ status }: { status: PilotStatus }) {
  const { name, unitId, health, maxHealth, shield, maxShield, energy, maxEnergy } = status;
  const isLow = health / maxHealth < LOW_HEALTH;
  return (
    <div className="pilot-panel pilot-left" data-low={isLow}>
      <div className="flex items-end gap-3">
        <GameIcon id={unitId} className="h-[74px] w-[74px]" />
        <div className="min-w-[250px]">
          <div className="pilot-label">{name}</div>
          <div className="flex items-baseline gap-2">
            <span className="pilot-number">{health}</span>
            <span className="pilot-dim text-sm">/ {maxHealth}</span>
            {maxShield > 0 && (
              <span className="pilot-shield ml-auto font-display text-lg">{shield}</span>
            )}
          </div>
          {maxShield > 0 && <Gauge value={shield} max={maxShield} className="is-shield" />}
          <Gauge value={health} max={maxHealth} className={isLow ? 'is-low' : 'is-health'} />
          {maxEnergy > 0 && <Gauge value={energy} max={maxEnergy} className="is-energy" />}
        </div>
      </div>
    </div>
  );
}

function AbilitySlot({
  ability,
  index,
  energy,
}: {
  ability: PilotAbility;
  index: number;
  energy: number;
}) {
  const { id, name, cooldown, longestCooldown, isReady, isUnlocked, energyCost } = ability;
  const waiting = longestCooldown > 0 ? Math.min(1, cooldown / longestCooldown) : 0;
  return (
    <div className="pilot-ability" data-ready={isReady} data-locked={!isUnlocked} title={name}>
      <GameIcon id={id} className="h-12 w-12" />
      {waiting > 0 && (
        <span className="pilot-wait" style={{ '--share': `${waiting * 360}deg` } as CSSProperties}>
          {Math.ceil(cooldown)}
        </span>
      )}
      <Key>{index + 1}</Key>
      {energyCost > 0 && <small data-short={energy < energyCost}>{energyCost}</small>}
    </div>
  );
}

/** Icons of what is most like it. */
const SUPPORT: Record<string, { icon: string; name: string }> = {
  dominion: { icon: 'shore_bombardment', name: 'Artillery' },
  synthesis: { icon: 'power_cannon', name: 'Lance' },
  swarm: { icon: 'acid_barrage', name: 'Brood' },
};

/** Help from above, which kills in person have to earn first. */
function Support({ faction, charge }: { faction: string; charge: number }) {
  const { icon, name } = SUPPORT[faction] ?? SUPPORT.dominion;
  const isReady = charge >= 1;
  return (
    <div className="pilot-support" data-ready={isReady} title="Kills charge it">
      <span
        className="pilot-support-ring"
        style={{ '--share': `${charge * 360}deg` } as CSSProperties}
      />
      <GameIcon id={icon} className="h-12 w-12" />
      <Key>X</Key>
      <small>{isReady ? name : `${Math.floor(charge * 100)} %`}</small>
    </div>
  );
}

function Weapon({ status }: { status: PilotStatus }) {
  const { abilities, damage, range, isMelee, energy, isVehicle, faction } = status;
  return (
    <div className="pilot-panel pilot-right flex flex-col items-end gap-2">
      {isVehicle && <Dashboard race={faction} />}
      {!isSpectatorMode() && (
        <div className="mb-3 flex items-end gap-2">
          <Support faction={faction} charge={status.charge} />
          {abilities.map((ability, index) => (
            <AbilitySlot key={ability.id} ability={ability} index={index} energy={energy} />
          ))}
        </div>
      )}
      {damage > 0 && (
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5" title="Damage">
            <Swords className="pilot-dim h-4 w-4" />
            <span className="pilot-number !text-3xl">{Math.round(damage)}</span>
          </span>
          {!isMelee && (
            <span className="flex items-center gap-1.5" title="Range">
              <Crosshair className="pilot-dim h-4 w-4" />
              <span className="font-display text-lg">{Math.round(range)} m</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function TargetName({ target }: { target: PilotTarget }) {
  const { name, kind, health, shield, isInReach, action, canSwap } = target;
  return (
    <div className="pilot-target" data-kind={kind}>
      <div className="font-display text-[13px] font-semibold tracking-wide">
        {name}
        {kind === 'enemy' && !isInReach && <span className="pilot-dim ml-2">out of range</span>}
      </div>
      {kind !== 'resource' && (
        <div className="pilot-target-bar">
          {shield !== null && <i className="is-shield" style={{ width: `${shield * 100}%` }} />}
          <i style={{ width: `${health * 100}%` }} />
        </div>
      )}
      {(action || canSwap) && (
        <div className="mt-1.5 flex justify-center gap-3 whitespace-nowrap text-xs">
          {action && (
            <span>
              <Key>E</Key> {action}
            </span>
          )}
          {canSwap && (
            <span>
              <Key>T</Key> Take over
            </span>
          )}
        </div>
      )}
    </div>
  );
}

type Line = readonly [string, string];

const AIMING: readonly Line[] = [
  ['Mouse', 'Look and aim'],
  ['Left button', 'Fire'],
];
const ANYBODY: readonly Line[] = [
  ['1 – 9', 'Abilities'],
  ['X', 'Support, once kills have charged it'],
  ['E', 'Use: gather, repair, get in'],
  ['F', 'Units nearby attack there'],
  ['G', 'Units nearby follow you'],
  ['T', 'Take over whom you look at'],
  ['Tab', 'Next unit'],
  ['– / +', 'Mouse speed'],
  ['Esc', 'Back to command'],
];
const WALKING: readonly Line[] = [
  ['W A S D', 'Move'],
  ...AIMING,
  ['Right button', 'Zoom, or block with blades and claws'],
  ['Shift', 'Dodge: nothing hits you'],
  ['Space', 'Jump'],
  ['V', 'Own eyes, or from behind'],
  ...ANYBODY,
];
const FLYING: readonly Line[] = [
  ['W A S D', 'Fly'],
  ...AIMING,
  ['Right button', 'Zoom'],
  ['Shift', 'Dodge: nothing hits you'],
  ['Space / C', 'Climb, or go down'],
  ...ANYBODY,
];
const DRIVING: readonly Line[] = [
  ['W / S', 'Drive, brake and back up'],
  ['A / D', 'Steer'],
  ...AIMING,
  ['Right button', 'Zoom'],
  ['Shift', 'Boost: nothing hits you at first'],
  ['Space', 'Handbrake, to slide around corners'],
  ...ANYBODY,
];

function Controls({ status }: { status: PilotStatus | null }) {
  const isDriving = status !== null && !status.isFlying && status.isVehicle;
  const lines = isDriving ? DRIVING : status?.isFlying ? FLYING : WALKING;
  return (
    <div className="pilot-help">
      <div className="pilot-label mb-2">Controls</div>
      <dl>
        {lines.map(([key, what]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <div className="pilot-label mb-2 mt-4">What good pilots do</div>
      <ul className="pilot-tips">
        <li>Aim at heads, and get behind machines and ships: twice the damage.</li>
        <li>Every hit in a row builds focus, up to 60% more damage. Misses cost it.</li>
        {isDriving ? (
          <li>At full speed, run over whoever is smaller.</li>
        ) : (
          <li>Block at the last moment and nothing gets through.</li>
        )}
        <li>Kills heal you and give you the next dodge.</li>
      </ul>
      <p className="pilot-dim mt-3 text-xs">
        <Key>H</Key> closes this
      </p>
    </div>
  );
}

/** Fades away by itself. */
function Message() {
  const message = usePilotStore((state) => state.message);
  if (!message) return null;
  return (
    <div key={message.at} role="status" className="pilot-message">
      {message.text}
    </div>
  );
}

function Kills() {
  const kills = usePilotStore((state) => state.kills);
  if (kills === 0) return null;
  return (
    <div key={kills} className="pilot-kills">
      {kills} {kills === 1 ? 'kill' : 'kills'}
    </div>
  );
}

const STREAKS = ['Double kill', 'Triple kill', 'Rampage', 'Unstoppable', 'Godlike'];

/** For several in quick succession. */
function Streak() {
  const streak = usePilotStore((state) => state.streak);
  if (streak < 2) return null;
  const rank = Math.min(STREAKS.length, streak - 1);
  return (
    <div key={streak} className="pilot-streak" data-rank={rank}>
      {STREAKS[rank - 1]}
    </div>
  );
}

/** Red at the edges, for every blow and for as long as there is little left. */
function Pain() {
  const element = useRef<HTMLDivElement>(null);
  const isLow = usePilotStore(
    ({ status }) => !!status && status.health / status.maxHealth < LOW_HEALTH
  );
  useEffect(() => {
    let frame = 0;
    const loop = (now: number): void => {
      frame = requestAnimationFrame(loop);
      const last = pilotReadout.blows.at(-1);
      const fresh = last ? Math.max(0, 1 - (now - last.at) / 420) * last.strength : 0;
      const pulse = isLow ? 0.16 + 0.1 * Math.sin(now / 260) : 0;
      if (element.current) element.current.style.opacity = String(Math.max(fresh, pulse));
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [isLow]);
  return <div ref={element} aria-hidden className="pilot-pain" />;
}

/** The tube of a scope, dark but for the round picture at its end. */
function Scope() {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const loop = (): void => {
      frame = requestAnimationFrame(loop);
      const { scope } = pilotReadout;
      if (element.current) element.current.style.opacity = String(Math.max(0, scope * 2 - 1));
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={element} aria-hidden className="pilot-scope" />;
}

/** Lets the display lag behind the head, like something that hangs in front of the eyes. */
function useSway(): (element: HTMLDivElement | null) => void {
  const element = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let frame = 0;
    const limit = (value: number): number => Math.max(-MOST_SWAY, Math.min(MOST_SWAY, value));
    const loop = (): void => {
      frame = requestAnimationFrame(loop);
      const { turnX, turnY, steps } = pilotReadout;
      const x = limit(-turnX * SWAY) + Math.sin(steps * Math.PI) * 1.4;
      const y = limit(-turnY * SWAY) + Math.abs(Math.sin(steps * Math.PI)) * 1.8;
      if (element.current) {
        element.current.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      }
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (next) => {
    element.current = next;
  };
}

/** What somebody sees who looks through the eyes of one of their units. */
export const PilotHUD = memo(function PilotHUD() {
  const phase = usePilotStore((state) => state.phase);
  const status = usePilotStore((state) => state.status);
  const target = usePilotStore((state) => state.target);
  const isRiding = usePilotStore((state) => state.isRiding);
  const isLeading = usePilotStore((state) => state.isLeading);
  const followers = usePilotStore((state) => state.followers);
  const isMouseFree = usePilotStore((state) => state.isMouseFree);
  const showsHelp = usePilotStore((state) => state.showsHelp);
  const isFromOutside = usePilotStore((state) => state.isFromOutside);
  const heir = usePilotStore((state) => state.heir);
  const sway = useSway();
  const race = status?.faction ?? 'dominion';
  if (phase === 'off') return null;

  return (
    <div className="pilot-hud" data-race={race} data-phase={phase}>
      {!isFromOutside && <VisorFrame race={race} />}
      <Pain />
      {phase === 'dying' ? (
        <div className="pilot-death">
          <h2>Signal lost</h2>
          <p>
            {heir ? (
              <>
                <Key>Click</Key> take over: {heir.name}
              </>
            ) : (
              'Nobody is left to take over'
            )}
            <span className="mx-4 opacity-40">|</span>
            <Key>Esc</Key> back to command
          </p>
        </div>
      ) : (
        <>
          {race === 'dominion' && <Scope />}
          <PilotReticle race={race} />
          {target && <TargetName target={target} />}
          <div ref={sway} className="absolute inset-0">
            <div className="pilot-top">
              <PilotCompass race={race} />
              <Kills />
            </div>
            <div className="pilot-map">
              <Minimap />
            </div>
            {status && <Vitals status={status} />}
            {status && <Weapon status={status} />}
            {showsHelp && <Controls status={status} />}
            <Streak />
            <Message />
            <div className="pilot-foot">
              {isRiding ? (
                <span>
                  {isSpectatorMode() ? (
                    <>
                      <Key>Tab</Key> next unit
                    </>
                  ) : (
                    <>
                      <Key>W A S D</Key> take control
                    </>
                  )}
                </span>
              ) : (
                <>
                  <span data-on={isLeading}>
                    <Users className="h-3.5 w-3.5" />
                    <Key>G</Key> {isLeading ? `${followers} following` : 'Follow me'}
                  </span>
                  <span>
                    <Footprints className="h-3.5 w-3.5" />
                    <Key>F</Key> Attack there
                  </span>
                </>
              )}
              {!status?.isVehicle && (
                <span>
                  <Eye className="h-3.5 w-3.5" />
                  <Key>V</Key> {isFromOutside ? 'Own eyes' : 'From behind'}
                </span>
              )}
              {!showsHelp && (
                <span>
                  <Key>H</Key> Controls
                </span>
              )}
              <span>
                <Key>Esc</Key> Command
              </span>
            </div>
          </div>
        </>
      )}
      {isMouseFree && phase !== 'leaving' && <div className="pilot-free">Click to go on</div>}
    </div>
  );
});
