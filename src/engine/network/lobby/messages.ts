/**
 * Messages exchanged between players over WebRTC data channels.
 *
 * Players form a star around the host, who relays gameplay messages between
 * guests. When the host leaves, the first guest takes their place.
 */

import type { GameSpeed, PlayerSlot, StartingResources } from '@/store/gameSetupStore';
import type { MapJson } from '@/data/maps/schema/MapJsonSchema';
import type { Departure, TurnPacket } from '../LockstepSession';

export interface LobbyState {
  playerSlots: PlayerSlot[];
  selectedMapId: string;
  startingResources: StartingResources;
  gameSpeed: GameSpeed;
  fogOfWar: boolean;
  heroes: boolean;
}

/** Messages the running match cares about. */
export type MatchMessage =
  | { type: 'turn'; packet: TurnPacket }
  | { type: 'requestTurns'; fromTick: number }
  | { type: 'playerLeft'; playerId: string; atTick: number }
  /** From a new host, who wants to know what everybody got from the one who left. */
  | { type: 'askKnownTurns' }
  | { type: 'knownTurns'; packets: TurnPacket[]; departures: Departure[] };

export interface RosterEntry {
  pubkey: string;
  slotId: string;
  name: string;
}

export type PeerMessage =
  | MatchMessage
  | { type: 'ping'; id: number }
  | { type: 'pong'; id: number }
  /** The host's slowest link, so guests can allow for the second hop of a relay. */
  | { type: 'relayLatency'; rtt: number }
  /** A guest wants to play something else. */
  | { type: 'chooseRace'; race: string }
  /** A map made by the host, sent once before the lobby refers to it. */
  | { type: 'customMap'; map: MapJson }
  | { type: 'lobbyState'; state: LobbyState; slotId: string }
  | { type: 'gameStart'; state: LobbyState; slotId: string }
  /** All guests, in the order in which they take over if the host leaves. */
  | { type: 'roster'; players: RosterEntry[] }
  /** Leaving on purpose: the other side should not wait for a reconnect. */
  | { type: 'leave' };
