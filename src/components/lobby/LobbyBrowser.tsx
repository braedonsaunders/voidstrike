'use client';

import { BaseModal } from '@/components/game/BaseModal';
import { usePublicLobbies } from '@/hooks/usePublicLobbies';

interface LobbyBrowserProps {
  onJoin: (code: string) => void;
  onClose: () => void;
}

/** Lists the lobbies that anyone can join. */
export function LobbyBrowser({ onJoin, onClose }: LobbyBrowserProps) {
  const { lobbies, isSearching } = usePublicLobbies();

  return (
    <BaseModal title="Open matches" isOpen onClose={onClose} width="640px">
      <div className="max-h-[52vh] min-h-48 overflow-y-auto">
        {lobbies.length === 0 ? (
          <p className="py-16 text-center text-sm text-white/60">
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
                  className="flex items-center gap-4 rounded-md border border-(--console-edge) bg-black/40 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-white">{lobby.hostName}</p>
                    <p className="truncate text-sm text-white/60">{lobby.mapName}</p>
                  </div>
                  <span className={`text-sm ${isFull ? 'text-red-400' : 'text-green-400'}`}>
                    {lobby.currentPlayers}/{lobby.maxPlayers} players
                  </span>
                  <button
                    onClick={() => onJoin(lobby.code)}
                    disabled={isFull}
                    className="menu-button disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isFull ? 'Full' : 'Join'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="mt-3 text-center text-xs text-white/50">
        Turn on &ldquo;Anyone can join&rdquo; to have yours listed here.
      </p>
    </BaseModal>
  );
}
