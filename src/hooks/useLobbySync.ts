'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  GAME_SPEED_VALUES,
  useGameSetupStore,
  type GameSpeed,
  type PlayerSlot,
  type StartingResources,
} from '@/store/gameSetupStore';
import { useMultiplayerStore, type GuestInfo, type LobbyStatus } from '@/store/multiplayerStore';
import { findMap, isBuiltInMap, mapDataToJson, useCustomMaps } from '@/data/maps';
import type { MapJson } from '@/data/maps/schema/MapJsonSchema';
import { lobbySession } from '@/engine/network/lobby/LobbySession';
import type { LobbyState } from '@/engine/network/lobby/messages';
import { debugInitialization } from '@/utils/debugLogger';
import { shouldEnableLobbyNetworking } from '@/app/game/setup/lobbySessionPolicy';

/** Lobby browsers forget listings after three minutes, so they are renewed before that. */
const LISTING_INTERVAL_MS = 60_000;

export interface UseLobbyOptions {
  playerName: string;
  isPublicLobby: boolean;
}

export interface LobbySyncState {
  // What to show: our own settings, or the host's when in someone else's lobby
  displayPlayerSlots: PlayerSlot[];
  displayMapId: string;
  displayStartingResources: StartingResources;
  displayGameSpeed: GameSpeed;
  displayFogOfWar: boolean;
  displayHeroes: boolean;
  displayActivePlayerCount: number;

  isGuestMode: boolean;
  isHost: boolean;
  lobbyStatus: LobbyStatus;
  lobbyCode: string | null;
  lobbyError: string | null;
  mySlotId: string | null;

  guests: GuestInfo[];
  hasOpenSlot: boolean;
  hasGuests: boolean;
  guestSlotCount: number;
  connectedGuestCount: number;

  joinLobby: (code: string, playerName: string) => Promise<void>;
  leaveLobby: () => void;
  kickGuest: (pubkey: string) => void;
  /** For guests, who have to ask the host. */
  chooseRace: (race: string) => void;
}

/** The settings a guest needs to load the same match as the host. */
export function getLobbyState(): LobbyState {
  const { playerSlots, selectedMapId, startingResources, gameSpeed, fogOfWar, heroes } =
    useGameSetupStore.getState();
  return { playerSlots, selectedMapId, startingResources, gameSpeed, fogOfWar, heroes };
}

let customMap: MapJson | null = null;

/** The selected map in a form that can be sent, if guests cannot have it already. */
function getCustomMap(id: string): MapJson | null {
  if (isBuiltInMap(id)) return null;
  if (customMap?.id !== id) {
    const map = findMap(id);
    customMap = map ? mapDataToJson(map) : null;
  }
  return customMap;
}

/** Keeps the lobby, its guests and the setup screen in step with each other. */
export function useLobbySync({ playerName, isPublicLobby }: UseLobbyOptions): LobbySyncState {
  const router = useRouter();
  const setup = useGameSetupStore();
  const { playerSlots, selectedMapId, startingResources, gameSpeed, fogOfWar, heroes } = setup;
  const { fillOpenSlotWithGuest, removeGuest, setPlayerSlotFaction } = setup;
  const { isHost, lobbyStatus, lobbyCode, lobbyError, guests } = useMultiplayerStore();

  const [received, setReceived] = useState<{ state: LobbyState; slotId: string } | null>(null);
  const isJoined = lobbyStatus === 'joining' || lobbyStatus === 'connected';
  const isGuestMode = lobbyStatus === 'connected' && !isHost;

  useEffect(() => {
    lobbySession.setCallbacks({
      onGuestJoin: fillOpenSlotWithGuest,
      onGuestLeave: removeGuest,
      onGuestRace: setPlayerSlotFaction,
      onLobbyState: (state, slotId) => setReceived({ state, slotId }),
      onCustomMap: useCustomMaps.getState().receive,
      onGameStart: (state, slotId) => {
        debugInitialization.log('[Setup] Host started the game, playing as', slotId);
        const { setSelectedMap, startGame } = useGameSetupStore.getState();
        setSelectedMap(state.selectedMapId);
        useGameSetupStore.setState({
          playerSlots: state.playerSlots,
          startingResources: state.startingResources,
          gameSpeed: state.gameSpeed in GAME_SPEED_VALUES ? state.gameSpeed : 'normal',
          fogOfWar: state.fogOfWar,
          heroes: state.heroes,
        });
        startGame(slotId);
        router.push('/game');
      },
    });
    return () => lobbySession.setCallbacks(null);
  }, [fillOpenSlotWithGuest, removeGuest, setPlayerSlotFaction, router]);

  // Publish a lobby only while someone could actually join it
  const needsLobby = shouldEnableLobbyNetworking(playerSlots, isPublicLobby);
  useEffect(() => {
    if (isJoined) return;
    if (needsLobby && lobbyStatus === 'disabled') void lobbySession.host();
    else if (!needsLobby && lobbyStatus === 'hosting') lobbySession.leave();
  }, [needsLobby, isJoined, lobbyStatus]);

  // A failed attempt should not stand in the way of the next one
  const hasFailed = lobbyStatus === 'error';
  useEffect(() => {
    if (hasFailed && !needsLobby) lobbySession.leave();
  }, [hasFailed, needsLobby]);

  // The connections carry over into the match, but not to any other page
  useEffect(
    () => () => {
      if (!useGameSetupStore.getState().gameStarted) lobbySession.leave();
    },
    []
  );

  useEffect(() => {
    if (lobbyStatus === 'hosting')
      lobbySession.sendLobbyState(getLobbyState(), getCustomMap(selectedMapId));
  }, [
    lobbyStatus,
    guests,
    playerSlots,
    selectedMapId,
    startingResources,
    gameSpeed,
    fogOfWar,
    heroes,
  ]);

  useEffect(() => {
    if (lobbyStatus !== 'hosting') return;
    if (!isPublicLobby) {
      void lobbySession.withdrawListing();
      return;
    }
    const publish = (): void => {
      const map = findMap(selectedMapId);
      if (!map) return;
      const taken = playerSlots.filter(({ type }) => type === 'human' || type === 'ai').length;
      const open = playerSlots.filter(({ type }) => type === 'open').length;
      void lobbySession.publishListing({
        hostName: playerName || 'Unknown Host',
        mapName: map.name,
        currentPlayers: taken,
        maxPlayers: taken + open,
      });
    };
    publish();
    const interval = setInterval(publish, LISTING_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isPublicLobby, lobbyStatus, playerSlots, playerName, selectedMapId]);

  const joinLobby = useCallback(async (code: string, name: string) => {
    setReceived(null);
    await lobbySession.join(code, name);
  }, []);
  const leaveLobby = useCallback(() => lobbySession.leave(), []);
  const kickGuest = useCallback((pubkey: string) => lobbySession.kick(pubkey), []);
  const chooseRace = useCallback((race: string) => lobbySession.chooseRace(race), []);

  const shown = isGuestMode && received ? received.state : getLobbyStateFrom(setup);

  return {
    displayPlayerSlots: shown.playerSlots,
    displayMapId: shown.selectedMapId,
    displayStartingResources: shown.startingResources,
    displayGameSpeed: shown.gameSpeed,
    displayFogOfWar: shown.fogOfWar,
    displayHeroes: shown.heroes,
    displayActivePlayerCount: shown.playerSlots.filter(
      ({ type }) => type === 'human' || type === 'ai'
    ).length,

    isGuestMode,
    isHost,
    lobbyStatus,
    lobbyCode,
    lobbyError,
    mySlotId: received?.slotId ?? null,

    guests,
    hasOpenSlot: playerSlots.some(({ type }) => type === 'open'),
    hasGuests: guests.length > 0,
    guestSlotCount: playerSlots.filter(({ isGuest }) => isGuest).length,
    connectedGuestCount: guests.filter(({ isConnected }) => isConnected).length,

    joinLobby,
    leaveLobby,
    kickGuest,
    chooseRace,
  };
}

function getLobbyStateFrom(setup: LobbyState): LobbyState {
  const { playerSlots, selectedMapId, startingResources, gameSpeed, fogOfWar, heroes } = setup;
  return { playerSlots, selectedMapId, startingResources, gameSpeed, fogOfWar, heroes };
}
