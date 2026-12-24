import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PeerLinkHandlers } from '@/engine/network/lobby/PeerLink';

interface Sent {
  kind: number;
  content: Record<string, string>;
}
interface FakeLink {
  handlers: PeerLinkHandlers;
  isOpen: boolean;
  isClosed: boolean;
  said: { type: string }[];
}

const wire = vi.hoisted(() => ({
  sent: [] as Sent[],
  listeners: [] as { kinds: number[]; hear: (event: { from: string; content: unknown }) => void }[],
  links: [] as FakeLink[],
}));

vi.mock('@/engine/network/lobby/iceServers', () => ({ getIceServers: async () => [] }));
vi.mock('@/engine/network/lobby/NostrSignaling', async (original) => ({
  ...(await original<object>()),
  NostrSignaling: class {
    public readonly publicKey = 'me';
    public async publish(kind: number, _tags: string[][], content: Sent['content']): Promise<void> {
      wire.sent.push({ kind, content });
    }
    public subscribe(
      filter: { kinds: number[] },
      hear: (event: { from: string; content: unknown }) => void
    ): () => void {
      const listener = { kinds: filter.kinds, hear };
      wire.listeners.push(listener);
      return () => void wire.listeners.splice(wire.listeners.indexOf(listener), 1);
    }
    public dispose(): void {}
  },
}));
vi.mock('@/engine/network/lobby/PeerLink', () => ({
  PeerLink: class {
    public readonly latency = { rtt: 0, jitter: 0 };
    public isOpen = false;
    public isClosed = false;
    constructor(
      _servers: unknown,
      public handlers: PeerLinkHandlers
    ) {
      wire.links.push(this);
    }
    public createOffer = async (): Promise<string> => 'offer';
    public acceptOffer = async (): Promise<string> => 'answer';
    public acceptAnswer = async (): Promise<void> => {};
    public said: { type: string }[] = [];
    public send = (message: { type: string }): boolean => {
      if (this.isOpen) this.said.push(message);
      return this.isOpen;
    };
    public close = (): void => void (this.isClosed = true);
  },
}));

const { lobbySession } = await import('@/engine/network/lobby/LobbySession');
const { EVENT_KINDS } = await import('@/engine/network/lobby/NostrSignaling');
const { useMultiplayerStore } = await import('@/store/multiplayerStore');

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
const hear = async (kind: number, from: string, content: unknown): Promise<void> => {
  for (const listener of [...wire.listeners]) {
    if (listener.kinds.includes(kind)) listener.hear({ from, content });
  }
  await settle();
};
const joins = (): Sent[] => wire.sent.filter(({ kind }) => kind === EVENT_KINDS.join);
const invite = (): Promise<void> =>
  hear(EVENT_KINDS.offer, 'host', { sdp: 'offer', attempt: joins().at(-1)!.content.attempt });

beforeEach(() => {
  vi.useFakeTimers();
  for (const list of Object.values(wire)) list.length = 0;
});
afterEach(() => {
  lobbySession.leave();
  lobbySession.setCallbacks(null);
  vi.useRealTimers();
});

it('tries again when a connection gets stuck or fails', async () => {
  const joining = lobbySession.join('ABCD', 'Friend');
  await settle();
  await invite();
  await vi.advanceTimersByTimeAsync(12_000);
  expect(wire.links[0].isClosed).toBe(true);
  expect(joins()).toHaveLength(2);

  // This one fails right away, so there is nothing to wait for
  await invite();
  wire.links[1].handlers.onLost();
  await settle();
  expect(joins()).toHaveLength(3);

  await invite();
  wire.links[2].isOpen = true;
  wire.links[2].handlers.onOpen();
  await joining;
  expect(useMultiplayerStore.getState().lobbyStatus).toBe('connected');
  expect(new Set(joins().map(({ content }) => content.attempt)).size).toBe(3);
});

it('comes back to the lobby after the page was asleep, with the same race', async () => {
  const joining = lobbySession.join('ABCD', 'Friend');
  await settle();
  await invite();
  wire.links[0].isOpen = true;
  wire.links[0].handlers.onOpen();
  await joining;
  lobbySession.chooseRace('swarm');

  wire.links[0].isOpen = false;
  wire.links[0].handlers.onLost();
  await settle();
  expect(useMultiplayerStore.getState()).toMatchObject({
    lobbyStatus: 'connected',
    connectionStatus: 'reconnecting',
  });
  await invite();
  wire.links[1].isOpen = true;
  wire.links[1].handlers.onOpen();
  await settle();
  expect(useMultiplayerStore.getState().connectionStatus).toBe('connected');
  expect(wire.links[1].said).toContainEqual({ type: 'chooseRace', race: 'swarm' });
});

it('leaves the lobby when the host is not there any more', async () => {
  const joining = lobbySession.join('ABCD', 'Friend');
  await settle();
  await invite();
  wire.links[0].isOpen = true;
  wire.links[0].handlers.onOpen();
  await joining;
  wire.links[0].handlers.onLost();
  await vi.advanceTimersByTimeAsync(25_000);
  expect(useMultiplayerStore.getState()).toMatchObject({
    lobbyStatus: 'error',
    lobbyError: 'The host closed the lobby',
  });
});

it('gives up in the end and says why', async () => {
  const joining = lobbySession.join('ABCD', 'Friend');
  for (let i = 0; i < 3; i++) {
    await settle();
    await invite();
    await vi.advanceTimersByTimeAsync(12_000);
  }
  await joining;
  const { lobbyStatus, lobbyError } = useMultiplayerStore.getState();
  expect(lobbyStatus).toBe('error');
  expect(lobbyError).toMatch(/network/);
});

it('does not ask again when the lobby is full', async () => {
  const joining = lobbySession.join('ABCD', 'Friend');
  await settle();
  const { attempt } = joins()[0].content;
  await hear(EVENT_KINDS.reject, 'host', { reason: 'The lobby is full', attempt });
  await joining;
  expect(joins()).toHaveLength(1);
  expect(useMultiplayerStore.getState().lobbyError).toBe('The lobby is full');
});

it('gives the place of somebody who never arrives to the next one', async () => {
  const onGuestJoin = vi.fn(() => 'player2');
  const onGuestLeave = vi.fn();
  const nothing = vi.fn();
  lobbySession.setCallbacks({
    onGuestJoin,
    onGuestLeave,
    onGuestRace: nothing,
    onCustomMap: nothing,
    onLobbyState: nothing,
    onGameStart: nothing,
  });
  await lobbySession.host();
  await hear(EVENT_KINDS.join, 'friend', { name: 'Friend', attempt: 'a' });
  await hear(EVENT_KINDS.join, 'friend', { name: 'Friend', attempt: 'b' });
  // Another server delivers the first request late
  await hear(EVENT_KINDS.join, 'friend', { name: 'Friend', attempt: 'a' });
  expect(wire.links).toHaveLength(2);
  expect(wire.links[0].isClosed).toBe(true);
  expect(wire.links[1].isClosed).toBe(false);
  expect(onGuestJoin).toHaveBeenCalledTimes(1);
  expect(useMultiplayerStore.getState().guests.map(({ isConnected }) => isConnected)).toEqual([
    false,
  ]);

  wire.links[1].handlers.onLost();
  expect(onGuestLeave).toHaveBeenCalledWith('player2');
  expect(useMultiplayerStore.getState().guests).toEqual([]);
});
