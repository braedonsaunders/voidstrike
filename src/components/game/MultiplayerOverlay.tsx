'use client';

import { useEffect, useState } from 'react';
import { RECONNECT_WINDOW_MS, lobbySession } from '@/engine/network/lobby/LobbySession';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import {
  getConnectionQuality,
  useMultiplayerStore,
  type ConnectionQuality,
} from '@/store/multiplayerStore';

/** Brief hiccups resolve on their own and are not worth covering the screen for. */
const SHOW_WAITING_AFTER_MS = 1500;

/** Give a player this long to come back before offering to go on without them. */
const OFFER_DROP_AFTER_MS = 10_000;

const QUALITY_COLORS: Record<ConnectionQuality, string> = {
  excellent: 'text-green-400',
  good: 'text-lime-400',
  poor: 'text-yellow-400',
  critical: 'text-red-400',
};

function returnToMenu(): void {
  window.location.href = '/';
}

function useNow(isActive: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isActive) return;
    const interval = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(interval);
  }, [isActive]);
  return now;
}

function Dialog({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div
        role="alertdialog"
        aria-label={title}
        className="bg-void-900 border border-void-700 rounded-lg p-8 max-w-md text-center shadow-2xl"
      >
        <h2 className="text-xl font-display text-white mb-3">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Explains why a networked match is not moving, and what can be done about it. */
export function MultiplayerOverlay() {
  const {
    isMultiplayer,
    isHost,
    connectionStatus,
    waitingFor,
    waitingSince,
    disconnectedPlayers,
    desyncTick,
    hasHostLeft,
    isChangingHost,
  } = useMultiplayerStore();
  const playerSlots = useGameSetupStore((state) => state.playerSlots);
  const hasStarted = useGameStore((state) => state.gameTime > 0);
  const [isDismissed, setIsDismissed] = useState(false);
  const now = useNow(waitingSince !== null);

  if (!isMultiplayer) return null;

  if (desyncTick !== null) {
    return (
      <Dialog title="The match went out of sync">
        <p className="text-void-300 mb-6">
          Your game no longer matches the other player&apos;s, so it cannot continue. This is a bug
          in the game, not something either of you did.
        </p>
        <button onClick={returnToMenu} className="game-button-primary px-6 py-3 font-display">
          Return to Menu
        </button>
      </Dialog>
    );
  }

  if (hasHostLeft && !isDismissed) {
    return (
      <Dialog title="The host left the match">
        <p className="text-void-300 mb-6">The others could not be reached without them.</p>
        <div className="flex justify-center gap-3">
          <button onClick={() => setIsDismissed(true)} className="game-button px-6 py-3">
            Keep Playing
          </button>
          <button onClick={returnToMenu} className="game-button-primary px-6 py-3 font-display">
            Return to Menu
          </button>
        </div>
      </Dialog>
    );
  }

  const waitedMs = waitingSince === null ? 0 : now - waitingSince;
  if (waitingFor.length === 0 || waitedMs < SHOW_WAITING_AFTER_MS) return null;

  const names = waitingFor
    .map((id) => playerSlots.find((slot) => slot.id === id)?.name ?? id)
    .join(', ');
  const isReconnecting =
    connectionStatus === 'reconnecting' ||
    waitingFor.some((id) => disconnectedPlayers.includes(id));
  const secondsLeft = Math.max(0, Math.ceil((RECONNECT_WINDOW_MS - waitedMs) / 1000));

  return (
    <Dialog title={hasStarted ? 'Waiting for connection' : 'Waiting for players'}>
      <div className="w-12 h-12 mx-auto mb-5 border-4 border-void-600 border-t-void-400 rounded-full animate-spin" />
      <p className="text-void-300 mb-5">
        {isChangingHost
          ? `The host left. Connecting everybody again... (${secondsLeft}s)`
          : connectionStatus === 'reconnecting'
            ? `You lost your connection. Reconnecting... (${secondsLeft}s)`
            : isReconnecting
              ? `${names} lost their connection. Waiting for them to return... (${secondsLeft}s)`
              : hasStarted
                ? `${names} is not responding.`
                : `${names} is still loading.`}
      </p>
      <div className="flex justify-center gap-3">
        {isHost && waitedMs > OFFER_DROP_AFTER_MS && (
          <button
            onClick={() => waitingFor.forEach((id) => lobbySession.dropPlayer(id))}
            className="game-button px-4 py-2"
          >
            Continue Without Them
          </button>
        )}
        <button onClick={returnToMenu} className="game-button px-4 py-2">
          Leave Match
        </button>
      </div>
    </Dialog>
  );
}

/** Ping readout for the HUD. */
export function ConnectionIndicator() {
  const { isMultiplayer, connectionStatus, latencyMs, jitterMs } = useMultiplayerStore();
  if (!isMultiplayer || connectionStatus !== 'connected') return null;

  const quality = getConnectionQuality(latencyMs, jitterMs);
  return (
    <span
      className={`font-mono text-xs ${QUALITY_COLORS[quality]}`}
      title={`Connection: ${quality} (jitter ${Math.round(jitterMs)} ms)`}
    >
      {Math.round(latencyMs)} ms
    </span>
  );
}
