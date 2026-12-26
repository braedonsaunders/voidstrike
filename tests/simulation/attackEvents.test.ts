import { describe, expect, it } from 'vitest';
import { Transform } from '@/engine/components/Transform';
import type { WorkerToMainMessage } from '@/engine/workers/types';
import { createHeadlessMatch, humanSlots, runTicks } from './headlessMatch';

describe('attack events', () => {
  it('tell where each attacker stands, even if many attack at the same time', async () => {
    const attacks: { entityId: number; from: number[]; to: number[]; tick: number }[] = [];
    const wrong: string[] = [];
    const { game } = await createHeadlessMatch({
      map: 'battle_arena',
      slots: humanSlots(2),
      victoryConditions: false,
      onMessage: (message: WorkerToMainMessage) => {
        if (message.type !== 'events') return;
        for (const event of message.events) {
          if (event.type !== 'combat:attack' || event.attackerEntityId === undefined) continue;
          const at = game.world.getEntity(event.attackerEntityId)?.get<Transform>('Transform');
          const { attackerPos: from, targetPos: to } = event;
          if (!at || !from || !to) continue;
          attacks.push({
            entityId: event.attackerEntityId,
            from: [from.x, from.y],
            to: [to.x, to.y],
            tick: game.getCurrentTick(),
          });
          if (Math.hypot(from.x - at.x, from.y - at.y) > 1) wrong.push(event.attackerId);
        }
      },
    });
    for (let i = 0; i < 6; i++) {
      game.spawnUnit('trooper', 104, 48 + i * 2, 'player1');
      game.spawnUnit('spitter', 108, 48 + i * 2, 'player2');
    }
    // As the worker does after every step
    const sendEvents = Reflect.get(game, 'sendEvents') as () => void;
    for (let i = 0; i < 100; i++) {
      runTicks(game, 1);
      sendEvents.call(game);
    }

    const ticks = new Set(attacks.map(({ tick }) => tick));
    expect(attacks.length).toBeGreaterThan(ticks.size);
    expect(wrong).toEqual([]);
  });
});
