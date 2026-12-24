'use client';

import {
  ArrowLeft,
  Check,
  Copy,
  Maximize,
  Minimize,
  Plus,
  Search,
  Volume2,
  VolumeX,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ALL_MAPS, findMap, useCustomMaps } from '@/data/maps';
import { DEFAULT_PLAYER_NAME, useGameSetupStore, type PlayerSlot } from '@/store/gameSetupStore';
import { KeyArt } from '@/components/ui/KeyArt';
import { InstallAppButton } from '@/components/pwa/InstallPrompt';
import { LobbyBrowser } from '@/components/lobby/LobbyBrowser';
import { getStartGameButtonState } from './getStartGameButtonState';

// Extracted components
import {
  MapPreview,
  PlayerSlotRow,
  RaceCards,
  SettingSelect,
  JoinLobbyModal,
} from '@/components/game-setup';

// Extracted hooks
import { useGameSetupMusic } from '@/hooks/useGameSetupMusic';
import { usePreloadModels } from '@/hooks/usePreloadModels';
import { useMultiplayerStore } from '@/store/multiplayerStore';
import { useLobbySync } from '@/hooks/useLobbySync';
import { useGameStart } from '@/hooks/useGameStart';

const ICON_BUTTON =
  'flex h-9 w-9 items-center justify-center rounded-md bg-white/10 transition-colors hover:bg-white/20';
const HEADER_BUTTON = 'menu-button !px-4 !py-2 !text-[13px] disabled:opacity-40';
const FIELD =
  'rounded-md border border-white/15 bg-black/40 px-3 py-1.5 text-sm placeholder:text-white/40 focus:border-accent-bright focus:outline-hidden';

/** Why the match cannot start yet. */
const START_PROBLEMS: Record<string, string> = {
  hydrating: 'Preparing…',
  'not-enough-players': 'At least two players are needed',
  'waiting-for-guests': 'Waiting for players to join',
};

function Panel({
  title,
  action,
  className = '',
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`setup-panel p-4 ${className}`}>
      <div className="mb-3 flex shrink-0 items-center justify-between gap-4">
        <h2 className="console-readout shrink-0 font-display text-[15px] font-semibold tracking-wide">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function GameSetupPage() {
  const router = useRouter();

  // UI state
  const [isHydrated, setIsHydrated] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showLobbyBrowser, setShowLobbyBrowser] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [playerName, setPlayerName] = useState(DEFAULT_PLAYER_NAME);
  const [codeCopied, setCodeCopied] = useState(false);
  const [isPublicLobby, setIsPublicLobby] = useState(false);
  const [mapSearch, setMapSearch] = useState('');

  // Music and fullscreen
  const { musicEnabled, isFullscreen, handleMusicToggle, toggleFullscreen } = useGameSetupMusic();
  usePreloadModels();

  // Lobby sync (multiplayer)
  const {
    displayPlayerSlots,
    displayMapId,
    displayStartingResources,
    displayGameSpeed,
    displayFogOfWar,
    displayActivePlayerCount,
    isGuestMode,
    isHost,
    lobbyStatus,
    lobbyCode,
    lobbyError,
    guests,
    hasOpenSlot,
    guestSlotCount,
    connectedGuestCount,
    mySlotId,
    joinLobby,
    leaveLobby,
    kickGuest,
    chooseRace,
  } = useLobbySync({ playerName, isPublicLobby });
  const connectionStatus = useMultiplayerStore((state) => state.connectionStatus);

  // Game start handling
  const { startGameError, handleStartGame } = useGameStart({
    guestSlotCount,
    connectedGuestCount,
  });

  // Game setup store (for host controls)
  const {
    selectedMapId,
    startingResources,
    gameSpeed,
    fogOfWar,
    playerSlots,
    setSelectedMap,
    setStartingResources,
    setGameSpeed,
    setFogOfWar,
    setPlayerSlotType,
    setPlayerSlotColor,
    setPlayerSlotFaction,
    setPlayerSlotAIDifficulty,
    setPlayerSlotTeam,
    setPlayerSlotName,
    addPlayerSlot,
    removePlayerSlot,
  } = useGameSetupStore();

  // Map filtering
  const savedMaps = useCustomMaps((state) => state.saved);
  const loadSavedMaps = useCustomMaps((state) => state.load);
  useEffect(() => void loadSavedMaps(), [loadSavedMaps]);
  // Maps still being made in the editor may not have room for two players yet
  const customMaps = savedMaps.filter(({ spawns }) => spawns.length >= 2);
  const builtInMaps = Object.values(ALL_MAPS).filter((map) => !map.isSpecialMode);
  const maps = [...customMaps, ...builtInMaps].filter(
    (map) =>
      map.name.toLowerCase().includes(mapSearch.toLowerCase()) ||
      map.biome.toLowerCase().includes(mapSearch.toLowerCase())
  );
  const selectedMap = findMap(selectedMapId) ?? builtInMaps[0];
  const displayMap = findMap(displayMapId) ?? builtInMaps[0];

  // Count active players
  const activePlayerCount = playerSlots.filter(
    (s: PlayerSlot) => s.type === 'human' || s.type === 'ai'
  ).length;

  // Player slot limits
  const maxPlayersForMap = selectedMap.maxPlayers;
  const canAddPlayer = playerSlots.length < maxPlayersForMap && playerSlots.length < 8;
  const canRemovePlayer = playerSlots.length > 2;
  const ownSlot = isGuestMode
    ? displayPlayerSlots.find(({ id }) => id === mySlotId)
    : playerSlots.find(({ type, isGuest }) => type === 'human' && !isGuest);
  const startGameButtonState = getStartGameButtonState({
    activePlayerCount,
    connectedGuestCount,
    guestSlotCount,
    isHydrated,
  });

  // Handle map selection - trim excess players if new map has fewer slots
  const handleMapSelect = (mapId: string) => {
    const newMap = findMap(mapId);
    if (newMap) {
      setSelectedMap(mapId);
      let currentSlots = useGameSetupStore.getState().playerSlots;
      while (currentSlots.length > newMap.maxPlayers) {
        const lastSlot = currentSlots[currentSlots.length - 1];
        if (lastSlot) {
          removePlayerSlot(lastSlot.id);
          currentSlots = useGameSetupStore.getState().playerSlots;
        } else {
          break;
        }
      }
    }
  };

  const handleJoinLobby = async () => {
    if (joinCode.length === 4) {
      await joinLobby(joinCode, playerName);
    }
  };

  // Close join modal when connected
  useEffect(() => {
    setIsHydrated(true); // eslint-disable-line react-hooks/set-state-in-effect -- hydration gate keeps initial lobby clicks from being dropped before client interactivity
  }, []);

  useEffect(() => {
    if (lobbyStatus === 'connected' && showJoinModal) {
      setShowJoinModal(false); // eslint-disable-line react-hooks/set-state-in-effect -- closing modal in response to connection status change
    }
  }, [lobbyStatus, showJoinModal]);

  // Sync player name with first slot
  const firstSlotId = playerSlots[0]?.id;
  const firstSlotName = playerSlots[0]?.name;
  const ownName = playerName === DEFAULT_PLAYER_NAME ? 'Player 1' : playerName;
  useEffect(() => {
    if (firstSlotId && !isGuestMode && ownName !== firstSlotName) {
      setPlayerSlotName(firstSlotId, ownName);
    }
  }, [ownName, firstSlotId, firstSlotName, isGuestMode, setPlayerSlotName]);

  return (
    <main data-race={ownSlot?.faction} className="race-theme relative h-screen text-white">
      <KeyArt key={displayMap.biome} name={`loading_${displayMap.biome}`}>
        <div className="absolute inset-0 bg-black/70" />
      </KeyArt>

      <div className="absolute inset-0 mx-auto flex max-w-[92rem] flex-col px-6">
        <header className="flex shrink-0 flex-wrap items-center gap-3 py-5">
          <Link href="/" className={ICON_BUTTON} aria-label="Back to menu" title="Back to menu">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <h1 className="mr-auto font-display text-2xl">
            {!isGuestMode
              ? 'New match'
              : connectionStatus === 'reconnecting'
                ? 'Connection lost, coming back…'
                : 'Joining a match'}
          </h1>
          {isGuestMode ? (
            <button
              onClick={leaveLobby}
              className="rounded-md bg-red-900/60 px-4 py-2 text-sm text-red-100 transition-colors hover:bg-red-800/70"
            >
              Leave lobby
            </button>
          ) : (
            <>
              <button
                onClick={() => setShowLobbyBrowser(true)}
                disabled={lobbyStatus === 'joining'}
                className={HEADER_BUTTON}
              >
                Browse lobbies
              </button>
              <button
                onClick={() => setShowJoinModal(true)}
                disabled={lobbyStatus === 'joining'}
                className={HEADER_BUTTON}
              >
                Join with a code
              </button>
            </>
          )}
          <button
            onClick={handleMusicToggle}
            className={ICON_BUTTON}
            aria-label={musicEnabled ? 'Mute music' : 'Play music'}
            title={musicEnabled ? 'Mute music' : 'Play music'}
          >
            {musicEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            onClick={toggleFullscreen}
            className={ICON_BUTTON}
            aria-label={isFullscreen ? 'Leave full screen' : 'Full screen'}
            title={isFullscreen ? 'Leave full screen' : 'Full screen'}
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
          <InstallAppButton className={ICON_BUTTON} iconClassName="h-4 w-4" />
        </header>

        <div className="grid min-h-0 flex-1 content-start gap-6 lg:content-stretch lg:grid-rows-[minmax(0,1fr)] overflow-y-auto pb-4 lg:grid-cols-[1fr_24rem] xl:grid-cols-[1fr_27rem] lg:overflow-hidden">
          <div className="flex flex-col gap-4 lg:min-h-0" aria-label="Match">
            {ownSlot && (
              <RaceCards
                race={ownSlot.faction}
                isReadOnly={false}
                onChange={(race) => {
                  if (isGuestMode) chooseRace(race);
                  else setPlayerSlotFaction(ownSlot.id, race);
                }}
              />
            )}
            <Panel
              title={`Players ${displayActivePlayerCount}/${displayMap.maxPlayers}`}
              className="flex flex-col lg:min-h-0 lg:flex-1"
            >
              <ul className="space-y-1.5 lg:short:space-y-1 lg:min-h-0 lg:overflow-y-auto">
                {displayPlayerSlots.map((slot, index) => (
                  <PlayerSlotRow
                    key={slot.id}
                    slot={slot}
                    index={index}
                    onTypeChange={(type) => setPlayerSlotType(slot.id, type)}
                    onColorChange={(colorId) => setPlayerSlotColor(slot.id, colorId)}
                    onDifficultyChange={(diff) => setPlayerSlotAIDifficulty(slot.id, diff)}
                    onRaceChange={(race) => {
                      if (isGuestMode) chooseRace(race);
                      else setPlayerSlotFaction(slot.id, race);
                    }}
                    onTeamChange={(team) => setPlayerSlotTeam(slot.id, team)}
                    onRemove={() => {
                      const guest = slot.isGuest && guests.find(({ slotId }) => slotId === slot.id);
                      if (guest) kickGuest(guest.pubkey);
                      else if (!slot.isGuest) removePlayerSlot(slot.id);
                    }}
                    canRemove={canRemovePlayer && !isGuestMode}
                    isLocalPlayer={isGuestMode ? slot.id === mySlotId : false}
                    isReadOnly={isGuestMode}
                  />
                ))}
                {!isGuestMode && (
                  <li>
                    {canAddPlayer ? (
                      <button
                        onClick={addPlayerSlot}
                        className="flex h-11 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-white/20 text-sm text-white/60 transition-colors hover:border-white/50 hover:text-white"
                      >
                        <Plus className="h-4 w-4" /> Add player
                      </button>
                    ) : (
                      maxPlayersForMap < 8 && (
                        <p className="py-2 text-center text-sm text-white/45">
                          This map is full. Larger maps have room for more players.
                        </p>
                      )
                    )}
                  </li>
                )}
              </ul>
            </Panel>

            <div className="grid shrink-0 gap-4 md:grid-cols-2">
              <Panel title="Rules" className={isHost ? '' : 'xl:col-span-2'}>
                <div className="grid grid-cols-3 gap-3">
                  <SettingSelect
                    label="Resources"
                    value={isGuestMode ? displayStartingResources : startingResources}
                    isReadOnly={isGuestMode}
                    options={[
                      { value: 'normal', label: 'Normal' },
                      { value: 'high', label: 'High' },
                      { value: 'insane', label: 'Insane' },
                    ]}
                    onChange={setStartingResources}
                  />
                  <SettingSelect
                    label="Game speed"
                    value={isGuestMode ? displayGameSpeed : gameSpeed}
                    isReadOnly={isGuestMode}
                    options={[
                      { value: 'slower', label: '0.5x' },
                      { value: 'normal', label: '1x' },
                      { value: 'faster', label: '1.5x' },
                      { value: 'fastest', label: '2x' },
                    ]}
                    onChange={setGameSpeed}
                  />
                  <label className="flex cursor-pointer flex-col gap-1.5 text-xs text-white/60">
                    Fog of war
                    <input
                      type="checkbox"
                      role="switch"
                      aria-checked={isGuestMode ? displayFogOfWar : fogOfWar}
                      checked={isGuestMode ? displayFogOfWar : fogOfWar}
                      disabled={isGuestMode}
                      onChange={(event) => setFogOfWar(event.target.checked)}
                      className="peer sr-only"
                    />
                    <span className="relative my-1.5 h-5 w-9 rounded-full bg-white/20 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-(--console-glow) peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-white" />
                  </label>
                </div>
              </Panel>

              {isHost && (
                <Panel
                  title="Play with friends"
                  action={
                    <>
                      {lobbyStatus === 'hosting' && lobbyCode && (
                        <button
                          onClick={() => {
                            void navigator.clipboard.writeText(lobbyCode);
                            setCodeCopied(true);
                            setTimeout(() => setCodeCopied(false), 1500);
                          }}
                          title="Copy the code"
                          className="-my-1 flex items-center gap-2 rounded-md bg-accent px-3 py-1 transition-colors hover:bg-accent-bright"
                        >
                          <span className="font-mono text-lg tracking-[0.2em]">{lobbyCode}</span>
                          {codeCopied ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </button>
                      )}
                      {lobbyStatus === 'initializing' && (
                        <span className="text-sm text-white/50">Connecting…</span>
                      )}
                      {lobbyStatus === 'error' && (
                        <button
                          onClick={leaveLobby}
                          title={lobbyError ?? undefined}
                          className="text-sm text-red-300 underline hover:text-red-200"
                        >
                          Offline, try again
                        </button>
                      )}
                    </>
                  }
                >
                  <p className="mb-2.5 text-xs text-white/60">
                    {hasOpenSlot
                      ? 'Give friends this code. The match can start once they are here.'
                      : 'Set a player to “Open” and give a friend this code.'}
                    {connectedGuestCount > 0 && ` ${connectedGuestCount} connected.`}
                    {guests.length > connectedGuestCount &&
                      ` ${guests.length - connectedGuestCount} still connecting…`}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <label className="flex min-w-48 flex-1 items-center gap-3 text-sm text-white/80">
                      Your name
                      <input
                        type="text"
                        value={playerName}
                        onChange={(event) => setPlayerName(event.target.value)}
                        className={`${FIELD} min-w-0 flex-1`}
                      />
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-white/80">
                      Anyone can join
                      <input
                        type="checkbox"
                        checked={isPublicLobby}
                        onChange={(event) => setIsPublicLobby(event.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                    </label>
                  </div>
                </Panel>
              )}
            </div>
          </div>

          {isGuestMode ? (
            <section className="lg:min-h-0">
              <MapPreview map={displayMap} isCustom={false} isSelected />
              <p className="mt-3 text-sm text-white/70">{displayMap.description}</p>
            </section>
          ) : (
            <section className="flex flex-col lg:min-h-0" aria-label="Map">
              <label className="relative mb-3 shrink-0">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-white/40" />
                <input
                  type="search"
                  value={mapSearch}
                  onChange={(event) => setMapSearch(event.target.value)}
                  placeholder="Search maps"
                  aria-label="Search maps"
                  className={`${FIELD} w-full pl-9`}
                />
              </label>
              <div className="grid auto-rows-max content-start gap-3 sm:grid-cols-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-2 ">
                {maps.map((map) => (
                  <MapPreview
                    key={map.id}
                    map={map}
                    isCustom={savedMaps.includes(map)}
                    isSelected={selectedMapId === map.id}
                    onSelect={() => handleMapSelect(map.id)}
                    onEdit={() =>
                      router.push(`/game/setup/editor?map=${encodeURIComponent(map.id)}`)
                    }
                  />
                ))}
              </div>
            </section>
          )}
        </div>

        <footer className="flex shrink-0 items-center gap-6 border-t border-white/10 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg">{displayMap.name}</h2>
            <p className="truncate text-sm text-white/60">{displayMap.description}</p>
          </div>
          {isGuestMode ? (
            <p className="text-sm text-white/70">Waiting for the host to start</p>
          ) : (
            <>
              <p role="status" className="text-right text-sm text-amber-300">
                {startGameError ?? START_PROBLEMS[startGameButtonState.reason ?? ''] ?? ''}
              </p>
              <button
                onClick={handleStartGame}
                disabled={startGameButtonState.disabled}
                data-sound="confirm"
                className="menu-button menu-button-primary shrink-0 !px-14 !py-4 !text-[19px] font-semibold disabled:pointer-events-none disabled:opacity-40"
              >
                Start Game
              </button>
            </>
          )}
        </footer>
      </div>

      {/* Join Lobby Modal */}
      {showJoinModal && (
        <JoinLobbyModal
          playerName={playerName}
          onPlayerNameChange={setPlayerName}
          joinCode={joinCode}
          onJoinCodeChange={setJoinCode}
          lobbyStatus={lobbyStatus}
          lobbyError={lobbyError}
          onJoin={handleJoinLobby}
          onClose={() => setShowJoinModal(false)}
        />
      )}

      {/* Lobby Browser Modal */}
      {showLobbyBrowser && (
        <LobbyBrowser
          onJoin={(code) => {
            setJoinCode(code);
            setShowLobbyBrowser(false);
            setShowJoinModal(true);
            void joinLobby(code, playerName);
          }}
          onClose={() => setShowLobbyBrowser(false)}
        />
      )}
    </main>
  );
}
