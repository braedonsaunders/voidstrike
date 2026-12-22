import { describe, expect, it } from 'vitest';
import type { Selectable } from '@/engine/components/Selectable';
import type { TurnPacket } from '@/engine/network/LockstepSession';
import type { WorkerGame } from '@/engine/workers/WorkerGame';
import type { WorkerToMainMessage } from '@/engine/workers/types';
import {
  aiSlots,
  createHeadlessMatch,
  humanSlots,
  runTicks,
  type HeadlessMatch,
} from './headlessMatch';

const MINUTE = 60 * 20;

function ofType(match: HeadlessMatch, component: string, playerId: string) {
  return [...match.game.world.getEntitiesWith(component, 'Selectable')].filter(
    (entity) => entity.get<Selectable>('Selectable')!.playerId === playerId
  );
}

describe('a match between two computers', () => {
  it('is played to the end', { timeout: 120_000 }, async () => {
    const match = await createHeadlessMatch({
      map: 'crystal_caverns',
      slots: aiSlots(2, 'hard'),
    });

    runTicks(match.game, 5 * MINUTE);
    for (const playerId of ['player1', 'player2']) {
      expect(ofType(match, 'Building', playerId).length).toBeGreaterThan(5);
      expect(ofType(match, 'Unit', playerId).length).toBeGreaterThan(15);
    }

    const isOver = () => match.events.some(({ name }) => name === 'game:victory');
    while (!isOver() && match.game.getCurrentTick() < 30 * MINUTE) runTicks(match.game, 200);
    expect(isOver()).toBe(true);

    const { data } = match.events.find(({ name }) => name === 'game:victory')!;
    expect(data.winningPlayers).toHaveLength(1);
  });

  it('plays out the same way every time', { timeout: 120_000 }, async () => {
    const play = async (): Promise<number> => {
      const { game } = await createHeadlessMatch({
        map: 'void_assault',
        slots: aiSlots(2, 'hard'),
      });
      runTicks(game, 4 * MINUTE);
      return game.computeChecksum().value;
    };
    expect(await play()).toBe(await play());
  });
});

describe('a match between two people', () => {
  interface Client {
    game: WorkerGame;
    inbox: TurnPacket[];
    messages: WorkerToMainMessage[];
  }

  /** Two games that only know about each other through the turns they exchange. */
  async function connect(): Promise<Client[]> {
    const clients: Client[] = [];
    for (const [index, playerId] of ['player1', 'player2'].entries()) {
      const inbox: TurnPacket[] = [];
      const messages: WorkerToMainMessage[] = [];
      const { game } = await createHeadlessMatch({
        map: 'crystal_caverns',
        slots: humanSlots(2),
        localPlayerId: playerId,
        lockstep: { playerIds: ['player1', 'player2'], inputDelay: 4 },
        onMessage: (message) => {
          messages.push(message);
          // As it would arrive over the network: a copy, some time later
          if (message.type === 'turn')
            clients[1 - index]?.inbox.push(structuredClone(message.packet));
        },
      });
      clients.push({ game, inbox, messages });
    }
    return clients;
  }

  function deliver(clients: Client[]): void {
    for (const { game, inbox } of clients) {
      for (const packet of inbox.splice(0)) game.receiveTurn(packet);
    }
  }

  it('stays identical while both give orders', { timeout: 60_000 }, async () => {
    const clients = await connect();
    const [one, two] = clients;
    for (const { game } of clients) {
      // Starting announces the first turns. The test does the stepping itself
      game.start();
      game.stop();
    }
    deliver(clients);

    const workers = clients.map(({ game }, index) =>
      [...game.world.getEntitiesWith('Unit', 'Selectable')]
        .filter((e) => e.get<Selectable>('Selectable')!.playerId === `player${index + 1}`)
        .map(({ id }) => id)
    );
    for (let tick = 0; tick < MINUTE; tick++) {
      if (tick % 100 === 0) {
        clients.forEach(({ game }, index) =>
          game.issueCommand({
            tick: 0,
            playerId: `player${index + 1}`,
            type: 'MOVE',
            entityIds: workers[index],
            targetPosition: { x: 60 + tick / 20, y: 60 + index * 10 },
          })
        );
      }
      for (const { game } of clients) game.step();
      deliver(clients);
    }

    expect(one.game.getCurrentTick()).toBe(MINUTE);
    expect(one.game.computeChecksum()).toEqual(two.game.computeChecksum());
    expect(one.messages.concat(two.messages).filter(({ type }) => type === 'desync')).toEqual([]);
  });
});
