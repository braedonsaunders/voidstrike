import { create } from 'zustand';

/**
 * Multiplayer Store
 *
 * What the UI needs to know about the current network session. LobbySession owns
 * the connections and the worker owns the simulation; both report here.
 */

export type LobbyStatus =
  | 'disabled' // Single player, nothing is published
  | 'initializing'
  | 'hosting'
  | 'joining'
  | 'connected' // In someone else's lobby
  | 'error';

export type ConnectionStatus = 'disconnected' | 'connected' | 'reconnecting' | 'failed';

export type ConnectionQuality = 'excellent' | 'good' | 'poor' | 'critical';

export interface GuestInfo {
  pubkey: string;
  name: string;
  slotId: string;
  isConnected: boolean;
}

export interface MultiplayerState {
  /** Whether the running or upcoming match has other human players. */
  isMultiplayer: boolean;
  isHost: boolean;
  lobbyStatus: LobbyStatus;
  lobbyCode: string | null;
  lobbyError: string | null;
  guests: GuestInfo[];

  /** Link to the host, or the host's worst link to a guest. */
  connectionStatus: ConnectionStatus;
  latencyMs: number;
  jitterMs: number;

  /** Players the simulation is waiting for, and since when. */
  waitingFor: string[];
  waitingSince: number | null;
  /** Players whose connection is down. */
  disconnectedPlayers: string[];
  desyncTick: number | null;
  hasHostLeft: boolean;
  /** The host has left, and the players are finding each other again. */
  isChangingHost: boolean;

  reset: () => void;
}

const initialState = {
  isMultiplayer: false,
  isHost: true,
  lobbyStatus: 'disabled' as LobbyStatus,
  lobbyCode: null,
  lobbyError: null,
  guests: [],
  connectionStatus: 'disconnected' as ConnectionStatus,
  latencyMs: 0,
  jitterMs: 0,
  waitingFor: [],
  waitingSince: null,
  disconnectedPlayers: [],
  desyncTick: null,
  hasHostLeft: false,
  isChangingHost: false,
};

export const useMultiplayerStore = create<MultiplayerState>((set) => ({
  ...initialState,
  reset: () => set(initialState),
}));

export function isMultiplayerMode(): boolean {
  return useMultiplayerStore.getState().isMultiplayer;
}

export function getConnectionQuality(latencyMs: number, jitterMs: number): ConnectionQuality {
  if (latencyMs < 80 && jitterMs < 20) return 'excellent';
  if (latencyMs < 150 && jitterMs < 40) return 'good';
  if (latencyMs < 300 && jitterMs < 80) return 'poor';
  return 'critical';
}
