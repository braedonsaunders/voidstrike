/**
 * NostrSignaling - Finds and introduces players through public Nostr relays.
 *
 * Only connection setup goes through relays; the game itself is peer to peer.
 * Relays index single-letter tags, so lobbies are found by a "t" tag holding the
 * lobby code and direct messages by a "p" tag holding the recipient's key.
 *
 * The kinds used are addressable: a relay keeps one event per author, kind and
 * "d" tag. Every message therefore gets its own "d" value, or a host inviting
 * two guests at once would overwrite the first invitation.
 */

import { SimplePool, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';
import type { Filter } from 'nostr-tools';
import { debugNetworking } from '@/utils/debugLogger';

/**
 * Public relays that store our event kinds from anyone without signing up. Every
 * player uses all of them, so a few being down never keeps two players apart.
 */
const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://relay.ditto.pub',
  'wss://relay.snort.social',
  'wss://nostr.mom',
  'wss://bitcoiner.social',
  'wss://relay.damus.io',
];
/** Relays may forget messages after this long. */
const EVENT_LIFETIME_SECONDS = 600;
/** Tolerates relays and players whose clocks disagree. */
const CLOCK_TOLERANCE_SECONDS = 300;

export const EVENT_KINDS = {
  join: 30431,
  offer: 30433,
  answer: 30434,
  reject: 30435,
  publicLobby: 30436,
} as const;

export const PUBLIC_LOBBY_TAG = 'VOIDSTRIKE_PUBLIC';

export interface JoinRequest {
  name: string;
  /** Identifies one attempt, so late replies to an earlier one are ignored. */
  attempt: string;
}

export interface SignalEvent<T> {
  from: string;
  /** Seconds since 1970, by the sender's clock. */
  sentAt: number;
  content: T;
}

export class NostrSignaling {
  public readonly publicKey: string;

  private readonly secretKey = generateSecretKey();
  private readonly pool = new SimplePool({ enablePing: true, enableReconnect: true });
  private readonly subscriptions = new Set<{ close: () => void }>();

  constructor() {
    this.publicKey = getPublicKey(this.secretKey);
  }

  /**
   * Publish to every relay. Succeeds as soon as one accepts. A message with the
   * same id replaces the earlier one.
   */
  public async publish(
    kind: number,
    tags: string[][],
    content: unknown,
    id = createId()
  ): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const event = finalizeEvent(
      {
        kind,
        created_at: now,
        tags: [['d', id], ['expiration', String(now + EVENT_LIFETIME_SECONDS)], ...tags],
        content: JSON.stringify(content),
      },
      this.secretKey
    );
    await Promise.any(this.pool.publish(RELAYS, event)).catch(() => {
      throw new Error('Could not reach any matchmaking server');
    });
  }

  public subscribe<T>(filter: Filter, onEvent: (event: SignalEvent<T>) => void): () => void {
    const subscription = this.pool.subscribeMany(
      RELAYS,
      { since: Math.floor(Date.now() / 1000) - CLOCK_TOLERANCE_SECONDS, ...filter },
      {
        onevent: (event) => {
          try {
            onEvent({
              from: event.pubkey,
              sentAt: event.created_at,
              content: JSON.parse(event.content),
            });
          } catch (error) {
            debugNetworking.warn('[Signaling] Ignoring malformed event:', error);
          }
        },
      }
    );
    this.subscriptions.add(subscription);
    return () => {
      this.subscriptions.delete(subscription);
      subscription.close();
    };
  }

  public dispose(): void {
    for (const subscription of this.subscriptions) subscription.close();
    this.subscriptions.clear();
    try {
      this.pool.close(RELAYS);
    } catch (error) {
      debugNetworking.warn('[Signaling] Error closing relays:', error);
    }
  }
}

export function createId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}
