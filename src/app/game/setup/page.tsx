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
import { useGameSetupStore, type PlayerSlot } from '@/store/gameSetupStore';
import { KeyArt } from '@/components/ui/KeyArt';
import { InstallAppButton } from '@/components/pwa/InstallPrompt';
import { LobbyBrowser } from '@/components/lobby/LobbyBrowser';
import { getStartGameButtonState } from './getStartGameButtonState';

// Extracted components
import { MapPreview, PlayerSlotRow, SettingSelect, JoinLobbyModal } from '@/components/game-setup';

// Extracted hooks
import { useGameSetupMusic } from '@/hooks/useGameSetupMusic';
import { useLobbySync } from '@/hooks/useLobbySync';
import { useGameStart } from '@/hooks/useGameStart';

const ICON_BUTTON =
  'flex h-9 w-9 items-center justify-center rounded-md bg-white/10 transition-colors hover:bg-white/20';
const HEADER_BUTTON =
  'rounded-md bg-white/10 px-4 py-2 text-sm transition-colors hover:bg-white/20 disabled:opacity-40';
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
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg bg-black/45 p-4 backdrop-blur-md">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-base">{title}</h2>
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
  const [playerName, setPlayerName] = useState('Player');
  const [codeCopied, setCodeCopied] = useState(false);
  const [isPublicLobby, setIsPublicLobby] = useState(false);
  const [mapSearch, setMapSearch] = useState('');

  // Music and fullscreen
  const { musicEnabled, isFullscreen, handleMusicToggle, toggleFullscreen } = useGameSetupMusic();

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
    hasGuests,
    guestSlotCount,
    connectedGuestCount,
    mySlotId,
    joinLobby,
    leaveLobby,
    kickGuest,
    chooseRace,
  } = useLobbySync({ playerName, isPublicLobby });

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

  // Get used colors for duplicate prevention
  const usedColors = new Set(
    playerSlots
      .filter((s: PlayerSlot) => s.type === 'human' || s.type === 'ai')
      .map((s: PlayerSlot) => s.colorId)
  );

  // Count active players
  const activePlayerCount = playerSlots.filter(
    (s: PlayerSlot) => s.type === 'human' || s.type === 'ai'
  ).length;

  // Player slot limits
  const maxPlayersForMap = selectedMap.maxPlayers;
  const canAddPlayer = playerSlots.length < maxPlayersForMap && playerSlots.length < 8;
  const canRemovePlayer = playerSlots.length > 2;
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
  useEffect(() => {
    if (firstSlotId && !isGuestMode && playerName !== firstSlotName) {
      setPlayerSlotName(firstSlotId, playerName);
    }
  }, [playerName, firstSlotId, firstSlotName, isGuestMode, setPlayerSlotName]);

  return (
    <main className="relative h-screen text-white">
      <KeyArt key={displayMap.biome} name={`loading_${displayMap.biome}`}>
        <div className="absolute inset-0 bg-black/70" />
      </KeyArt>

      <div className="absolute inset-0 mx-auto flex max-w-7xl flex-col px-6">
        <header className="flex shrink-0 flex-wrap items-center gap-3 py-5">
          <Link href="/" className={ICON_BUTTON} aria-label="Back to menu" title="Back to menu">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <h1 className="mr-auto font-display text-2xl">
            {isGuestMode ? 'Joining a match' : 'New match'}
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

        <div className="grid min-h-0 flex-1 content-start gap-6 lg:content-stretch lg:grid-rows-[minmax(0,1fr)] overflow-y-auto pb-4 lg:grid-cols-[1fr_28rem] lg:overflow-hidden">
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
              <div className="grid content-start gap-3 sm:grid-cols-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-2 xl:grid-cols-3">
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

          <div className="space-y-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            <Panel
              title={`Players ${displayActivePlayerCount}/${displayMap.maxPlayers}`}
              action={
                !isGuestMode && (
                  <button
                    onClick={addPlayerSlot}
                    disabled={!canAddPlayer}
                    className="flex items-center gap-1 text-sm text-void-300 transition-colors hover:text-white disabled:pointer-events-none disabled:opacity-30"
                  >
                    <Plus className="h-4 w-4" /> Add
                  </button>
                )
              }
            >
              <div className="space-y-3">
                {displayPlayerSlots.map((slot, index) => (
                  <PlayerSlotRow
                    key={slot.id}
                    slot={slot}
                    index={index}
                    usedColors={usedColors}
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
              </div>
            </Panel>

            <Panel title="Rules">
              <SettingSelect
                label="Starting resources"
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
              <label className="flex cursor-pointer items-center justify-between py-1.5 text-sm text-white/80">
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
                <span className="relative h-5 w-9 rounded-full bg-white/20 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-accent peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-white" />
              </label>
            </Panel>

            {isHost && (
              <Panel
                title="Play with friends"
                action={
                  <>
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
                {lobbyStatus === 'hosting' && lobbyCode && (
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(lobbyCode);
                      setCodeCopied(true);
                      setTimeout(() => setCodeCopied(false), 1500);
                    }}
                    title="Copy the code"
                    className="mb-3 flex w-full items-center justify-between rounded-md bg-black/40 px-4 py-2 transition-colors hover:bg-black/70"
                  >
                    <span className="font-mono text-2xl tracking-[0.3em]">{lobbyCode}</span>
                    <span className="flex items-center gap-1.5 text-sm text-white/60">
                      {codeCopied ? (
                        <>
                          <Check className="h-4 w-4 text-green-400" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" /> Copy
                        </>
                      )}
                    </span>
                  </button>
                )}
                <p className="mb-3 text-sm text-white/60">
                  {hasOpenSlot
                    ? 'Give friends this code. The match can start once they are here.'
                    : 'Set a player to “Open” and give a friend this code.'}
                  {hasGuests && ` ${guests.length} connected.`}
                </p>
                <label className="flex items-center justify-between gap-4 text-sm text-white/80">
                  Your name
                  <input
                    type="text"
                    value={playerName}
                    onChange={(event) => setPlayerName(event.target.value)}
                    className={`${FIELD} w-48`}
                  />
                </label>
                <label className="mt-2 flex cursor-pointer items-center justify-between py-1 text-sm text-white/80">
                  Anyone can join
                  <input
                    type="checkbox"
                    checked={isPublicLobby}
                    onChange={(event) => setIsPublicLobby(event.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                </label>
              </Panel>
            )}
          </div>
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
                className="shrink-0 rounded-md bg-accent px-10 py-3.5 font-display text-base font-semibold tracking-wide transition-colors hover:bg-accent-bright disabled:pointer-events-none disabled:opacity-40"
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
