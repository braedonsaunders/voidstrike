import { expect, it, vi } from 'vitest';
import type { TurnPacket } from '@/engine/network/LockstepSession';
import type { WorkerGame } from '@/engine/workers/WorkerGame';
import type { WorkerToMainMessage } from '@/engine/workers/types';
import { Selectable } from '@/engine/components/Selectable';
import { createHeadlessMatch, humanSlots } from './headlessMatch';

vi.setConfig({ testTimeout: 60_000 });

interface Client {
  id: string;
  game: WorkerGame;
  messages: WorkerToMainMessage[];
}

const IDS = ['player1', 'player2', 'player3', 'player4'];

/** Four people who only know about each other through what gets delivered between them. */
async function connect(): Promise<Client[]> {
  const clients: Client[] = [];
  for (const id of IDS) {
    const messages: WorkerToMainMessage[] = [];
    const { game } = await createHeadlessMatch({
      map: 'tidefall',
      slots: humanSlots(4),
      localPlayerId: id,
      lockstep: { playerIds: IDS, inputDelay: 4 },
      onMessage: (message) => messages.push(message),
    });
    clients.push({ id, game, messages });
  }
  for (const { game } of clients) {
    game.start();
    game.stop();
  }
  return clients;
}

/** Hand over what has been said since the last time. */
function exchange(clients: Client[], isLost: (packet: TurnPacket, to: Client) => boolean): void {
  for (const from of clients) {
    for (const message of from.messages.splice(0)) {
      for (const to of clients) {
        if (to === from) continue;
        if (message.type === 'turn' && !isLost(message.packet, to)) {
          to.game.receiveTurn(structuredClone(message.packet));
        }
        if (message.type === 'playerLeft') to.game.removePlayer(message.playerId, message.atTick);
        expect(message.type).not.toBe('desync');
      }
    }
  }
}

const canStep = ({ game }: Client): boolean => Reflect.get(game, 'lockstep').canAdvance();

function play(clients: Client[], ticks: number, isLost: Parameters<typeof exchange>[1]): void {
  for (let i = 0; i < ticks; i++) {
    for (const client of clients) if (canStep(client)) client.game.step();
    exchange(clients, isLost);
  }
}

it('goes on in sync when the host leaves and the others know different things', async () => {
  const [host, ...others] = await connect();
  const everybody = [host, ...others];
  const nothing = (): boolean => false;
  exchange(everybody, nothing);
  const workers = [...host.game.world.getEntitiesWith('Unit', 'Selectable')].filter(
    (entity) => entity.get<Selectable>('Selectable')!.playerId === 'player1'
  );
  play(everybody, 100, nothing);
  host.game.issueCommand({
    tick: 0,
    playerId: 'player1',
    type: 'MOVE',
    entityIds: workers.map(({ id }) => id),
    targetPosition: { x: 60, y: 60 },
  });
  // Its last words reach only some, and one of the others never hears another either
  play(everybody, 12, ({ playerId }, to) => {
    if (playerId === 'player1') return to.id !== 'player4';
    return playerId === 'player3' && to.id === 'player2';
  });
  const ticks = others.map(({ game }) => game.getCurrentTick());
  expect(Math.max(...ticks)).toBeGreaterThan(Math.min(...ticks));

  // The first of them takes over, like in LobbySession
  const [next, ...rest] = others;
  for (const { game, messages } of rest) {
    messages.length = 0;
    game.shareKnownTurns();
    const known = messages.splice(0).find((message) => message.type === 'knownTurns')!;
    next.game.learnTurns(structuredClone(known.packets), known.departures);
  }
  next.messages.length = 0;
  next.game.finishHandover(['player1']);
  // As they do when they have to wait
  for (const { game } of others)
    for (const other of others) other.game.resendTurns(game.getCurrentTick() + 1);
  play(others, 400, nothing);

  // Whoever is behind catches up, to compare the same moment
  const now = Math.max(...others.map(({ game }) => game.getCurrentTick()));
  expect(now).toBeGreaterThan(450);
  for (const client of others) {
    while (client.game.getCurrentTick() < now && canStep(client)) client.game.step();
    expect(client.game.getCurrentTick()).toBe(now);
  }
  expect(new Set(others.map(({ game }) => game.computeChecksum().value)).size).toBe(1);
  // Whoever left has surrendered, for everybody at the same time
  const left = [...next.game.world.getEntitiesWith('Building', 'Selectable')];
  expect(left.some((e) => e.get<Selectable>('Selectable')!.playerId === 'player1')).toBe(false);
});
