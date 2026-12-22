'use client';

import { X } from 'lucide-react';
import { useEffect } from 'react';
import { usePublicLobbies } from '@/hooks/usePublicLobbies';

interface LobbyBrowserProps {
  onJoin: (code: string) => void;
  onClose: () => void;
}

/** Lists the lobbies that anyone can join. */
export function LobbyBrowser({ onJoin, onClose }: LobbyBrowserProps) {
  const { lobbies, isSearching } = usePublicLobbies();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs">
      <div
        role="dialog"
        aria-label="Public lobbies"
        className="mx-4 flex max-h-[80vh] w-full max-w-2xl flex-col rounded-lg border border-void-700 bg-void-950 shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-void-700 p-4">
          <h2 className="font-display text-lg text-white">Public Lobbies</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-sm text-void-300 transition-colors hover:bg-void-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-48 flex-1 overflow-y-auto p-3">
          {lobbies.length === 0 ? (
            <p className="py-16 text-center text-sm text-void-300">
              {isSearching
                ? 'Searching for lobbies…'
                : 'Nobody is hosting right now. New lobbies show up here by themselves.'}
            </p>
          ) : (
            <ul className="space-y-2">
              {lobbies.map((lobby) => {
                const isFull = lobby.currentPlayers >= lobby.maxPlayers;
                return (
                  <li
                    key={lobby.host}
                    className="flex items-center gap-4 rounded-sm border border-void-700 bg-void-900/40 p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">{lobby.hostName}</p>
                      <p className="truncate text-sm text-void-300">{lobby.mapName}</p>
                    </div>
                    <span className={`text-sm ${isFull ? 'text-red-400' : 'text-green-400'}`}>
                      {lobby.currentPlayers}/{lobby.maxPlayers} players
                    </span>
                    <button
                      onClick={() => onJoin(lobby.code)}
                      disabled={isFull}
                      className="rounded-sm bg-void-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {isFull ? 'Full' : 'Join'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <footer className="border-t border-void-800 p-3 text-center text-xs text-void-300">
          Turn on &ldquo;Make lobby public&rdquo; to have yours listed here.
        </footer>
      </div>
    </div>
  );
}
