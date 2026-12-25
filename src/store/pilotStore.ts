import { create } from 'zustand';

/** Who or what is in the crosshairs. */
export interface PilotTarget {
  entityId: number;
  name: string;
  kind: 'enemy' | 'friend' | 'resource';
  /** Shares of what it had at most. */
  health: number;
  shield: number | null;
  /** Whether a shot would reach it, or for friends and resources, whether something can be done. */
  isInReach: boolean;
  /** What happens on a click, if it is not a shot. */
  action: string | null;
  /** Whether somebody can go on as this one. */
  canSwap: boolean;
}

export interface PilotAbility {
  id: string;
  name: string;
  /** Seconds until it can be used again. */
  cooldown: number;
  longestCooldown: number;
  energyCost: number;
  isUnlocked: boolean;
  isReady: boolean;
}

export interface PilotStatus {
  name: string;
  unitId: string;
  health: number;
  maxHealth: number;
  shield: number;
  maxShield: number;
  energy: number;
  maxEnergy: number;
  faction: string;
  damage: number;
  /** In meters. */
  range: number;
  isFlying: boolean;
  /** Has a throttle, and is only seen from outside. */
  isVehicle: boolean;
  isMelee: boolean;
  abilities: readonly PilotAbility[];
  /** How close help from above is, 0-1. */
  charge: number;
}

export type PilotPhase = 'off' | 'entering' | 'steering' | 'dying' | 'leaving';

export interface PilotState {
  phase: PilotPhase;
  entityId: number | null;
  status: PilotStatus | null;
  target: PilotTarget | null;
  /** It carries out an order by itself, and somebody only looks through its eyes. */
  isRiding: boolean;
  isFromOutside: boolean;
  /** Whether others come along. */
  isLeading: boolean;
  followers: number;
  kills: number;
  /** Kills in quick succession. */
  streak: number;
  /** The mouse got away, for example to another window. */
  isMouseFree: boolean;
  message: { text: string; at: number } | null;
  showsHelp: boolean;
  /** Who could take over from somebody who has died. */
  heir: { entityId: number; name: string } | null;
}

const OFF: PilotState = {
  phase: 'off',
  entityId: null,
  status: null,
  target: null,
  isRiding: false,
  isFromOutside: false,
  isLeading: false,
  followers: 0,
  kills: 0,
  streak: 0,
  isMouseFree: false,
  message: null,
  showsHelp: false,
  heir: null,
};

export const usePilotStore = create<PilotState>(() => OFF);

export function resetPilotStore(): void {
  usePilotStore.setState(OFF);
}

export const isPiloting = (): boolean => usePilotStore.getState().phase !== 'off';

/** Whose eyes somebody at this screen looks through. */
export const getPilotedId = (): number | null => usePilotStore.getState().entityId;

/** Whether somebody at this screen steers it. Its shots are shown before the simulation has them. */
export function isSteered(entityId: number | undefined): boolean {
  const state = usePilotStore.getState();
  return entityId !== undefined && entityId === state.entityId && isInControl(state);
}

export const isInControl = ({ phase, isRiding }: PilotState): boolean =>
  !isRiding && (phase === 'steering' || phase === 'entering');

/**
 * Where the unit is right now, ahead of what the simulation has published, for whatever
 * draws it. Only while it is steered.
 */
export const pilotBody = {
  x: 0,
  y: 0,
  /** Of the hull, and of what it aims with. */
  rotation: 0,
  facing: 0,
  pitch: 0,
  /** Of its feet or its belly, in the world. */
  height: 0,
  /** Points up and down with the line of sight. */
  isTilting: false,
  /** What it turns around then: along the hull, and above its belly. */
  pivotAhead: 0,
  pivotUp: 0,
  speed: 0,
  /** To its right, in radians, and how much it slides, 0-1. */
  roll: 0,
  slip: 0,
  isAirborne: false,
  /** Nobody sees their own head. */
  isInside: false,
};

/** How far tilting moves its belly along the hull and up, so that the pivot stays in place. */
export function getTiltShift(): { ahead: number; up: number } {
  const { isTilting, pitch, pivotAhead, pivotUp } = pilotBody;
  if (!isTilting) return { ahead: 0, up: 0 };
  const [cos, sin] = [Math.cos(pitch), Math.sin(pitch)];
  return {
    ahead: pivotAhead - (pivotAhead * cos - pivotUp * sin),
    up: pivotUp - (pivotAhead * sin + pivotUp * cos),
  };
}

/** Something that somebody at this screen has just fired. */
export interface PilotShot {
  entityId: number;
  unitId: string;
  damageType: string;
  projectileType: string;
  /** Where it leaves the weapon and where it goes, with y as the height. */
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  isMelee: boolean;
  isFromOutside: boolean;
  /** Whether it is likely to hit somebody. */
  hasTarget: boolean;
  /** Something that bleeds. */
  isFlesh: boolean;
}

/** Changes with every frame, which would be too much for React. The display reads it itself. */
export const pilotReadout = {
  /** Like `Transform.rotation`. */
  heading: 0,
  /** 0 right after a shot, 1 when the next one is ready. */
  reload: 1,
  /** Where its gun points, in pixels from the middle, while it is still coming around. */
  gun: null as { x: number; y: number } | null,
  /** In meters per second, below 0 for backwards, and of the fastest it can go. */
  speed: 0,
  share: 0,
  /** How much its engine has to do, 0-1. */
  throttle: 0,
  /** From where one looks to where the hull points. */
  hull: 0,
  /** How far apart the crosshairs are, 0-1. */
  spread: 0,
  /** When something was last hit and killed, by `performance.now()`. */
  hitAt: -Infinity,
  killAt: -Infinity,
  /** A hit where it hurts most, and a blow that was stopped in time. */
  weakAt: -Infinity,
  parryAt: -Infinity,
  /** How well it goes, 0-1. */
  focus: 0,
  /** Where the head of whoever is aimed at is on the screen, in pixels from the middle. */
  head: null as { x: number; y: number; radius: number } | null,
  /** Whether a shot would hit where it hurts most. */
  isOnWeakSpot: false,
  isBlocking: false,
  blockAt: -Infinity,
  dodgeAt: -Infinity,
  dodgeReadyAt: -Infinity,
  /** How long it takes to get ready for the next one. */
  dodgeSeconds: 1,
  /** Where the last blows came from, as angles to the right of where one looks. */
  blows: [] as { angle: number; at: number; strength: number }[],
  zoom: 0,
  /** How far one looks through a scope, 0-1. */
  scope: 0,
  /** The last blow with claws or blades. */
  swingAt: -Infinity,
  /** How fast the view turns, for a display that lags behind a little. */
  turnX: 0,
  turnY: 0,
  steps: 0,
};
