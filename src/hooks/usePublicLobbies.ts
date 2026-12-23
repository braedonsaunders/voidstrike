'use client';

import { useEffect, useState } from 'react';
import {
  EVENT_KINDS,
  NostrSignaling,
  PUBLIC_LOBBY_TAG,
} from '@/engine/network/lobby/NostrSignaling';
import { LOBBY_CODE_LENGTH, type PublicListing } from '@/engine/network/lobby/LobbySession';

/** Hosts renew their listing every minute, so older ones have been abandoned. */
const MAX_AGE_SECONDS = 180;
const CLEANUP_INTERVAL_MS = 10_000;
/** Relays that have something to say do so well within this. */
const SEARCH_TIME_MS = 4000;

export interface PublicLobby extends PublicListing {
  code: string;
  host: string;
  /** Seconds since 1970. */
  updatedAt: number;
}

/** Lobbies anyone can join, kept up to date while the component is shown. */
export function usePublicLobbies(): { lobbies: PublicLobby[]; isSearching: boolean } {
  const [listings, setListings] = useState<ReadonlyMap<string, PublicLobby>>(new Map());
  const [isSearching, setIsSearching] = useState(true);

  useEffect(() => {
    const signaling = new NostrSignaling();
    signaling.subscribe<PublicListing & { code: string }>(
      { kinds: [EVENT_KINDS.publicLobby], '#t': [PUBLIC_LOBBY_TAG] },
      ({ from, sentAt, content }) => {
        if (typeof content.code !== 'string' || content.code.length !== LOBBY_CODE_LENGTH) return;
        setListings((known) => {
          // Relays answer in any order, so an older version can arrive last
          if ((known.get(from)?.updatedAt ?? 0) > sentAt) return known;
          return new Map(known).set(from, {
            code: content.code,
            host: from,
            hostName: String(content.hostName ?? '').slice(0, 24) || 'Unknown host',
            mapName: String(content.mapName ?? '').slice(0, 40),
            currentPlayers: Number(content.currentPlayers) || 1,
            maxPlayers: Number(content.maxPlayers) || 2,
            isClosed: Boolean(content.isClosed),
            updatedAt: sentAt,
          });
        });
      }
    );

    const cleanup = setInterval(() => {
      const oldest = Date.now() / 1000 - MAX_AGE_SECONDS;
      setListings(
        (known) => new Map([...known].filter(([, { updatedAt }]) => updatedAt >= oldest))
      );
    }, CLEANUP_INTERVAL_MS);
    const search = setTimeout(() => setIsSearching(false), SEARCH_TIME_MS);
    return () => {
      clearInterval(cleanup);
      clearTimeout(search);
      signaling.dispose();
    };
  }, []);

  const lobbies = [...listings.values()]
    .filter(({ isClosed }) => !isClosed)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return { lobbies, isSearching };
}
