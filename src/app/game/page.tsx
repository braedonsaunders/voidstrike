'use client';

import dynamic from 'next/dynamic';
import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useConsoleRace } from '@/components/game/console/useConsoleRace';
import { HUD } from '@/components/game/HUD';
import { MatchResultDialog } from '@/components/game/MatchResultDialog';
import { MultiplayerOverlay } from '@/components/game/MultiplayerOverlay';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { lobbySession } from '@/engine/network/lobby/LobbySession';
import { LoadingScreen } from '@/components/game/LoadingScreen';
import { DEFAULT_MAP, findMap } from '@/data/maps';
import { registerGamePageUnmount } from './gamePageLifecycle';

/** The loading screen, until there is something to load with. */
function Preparing() {
  const customMap = useGameSetupStore((state) => state.customMapData);
  const mapId = useGameSetupStore((state) => state.selectedMapId);
  const map = customMap ?? findMap(mapId) ?? DEFAULT_MAP;
  return <LoadingScreen mapName={map.name} biome={map.biome} progress={0} status="Initializing" />;
}

// Dynamic import for WebGPU game canvas (Three.js)
// No SSR - Three.js needs the browser
const WebGPUGameCanvas = dynamic(
  () => import('@/components/game/WebGPUGameCanvas').then((mod) => mod.WebGPUGameCanvas),
  { ssr: false, loading: () => <Preparing /> }
);

// Simple black screen fallback - no content to prevent flash
function BlackScreen() {
  return <div className="fixed inset-0 bg-black" />;
}

export default function GamePage() {
  const router = useRouter();
  const { gameStarted, endGame } = useGameSetupStore();
  const race = useConsoleRace();
  const [mounted, setMounted] = useState(false);
  const routeFallback = gameStarted ? <Preparing /> : <BlackScreen />;

  // Hydration mount pattern: intentionally triggers re-render after client hydration
  // to avoid SSR/client mismatch when rendering browser-only content
  useEffect(() => {
    setMounted(true); // eslint-disable-line react-hooks/set-state-in-effect -- intentional hydration pattern
  }, []);

  useEffect(() => {
    // Redirect to setup if game wasn't started from pregame lobby
    if (!gameStarted) {
      router.replace('/game/setup');
      return;
    }

    return registerGamePageUnmount(() => {
      lobbySession.leave();
      endGame();
    });
  }, [gameStarted, router, endGame]);

  // Keep an immediate route-level fallback visible while the game page hydrates
  if (!mounted || !gameStarted) {
    return routeFallback;
  }

  return (
    <div
      data-race={race}
      className="game-container race-theme fixed inset-0 overflow-hidden bg-black"
    >
      <Suspense fallback={routeFallback}>
        <WebGPUGameCanvas />
        <HUD />
        <MatchResultDialog />
        <MultiplayerOverlay />
      </Suspense>
    </div>
  );
}
