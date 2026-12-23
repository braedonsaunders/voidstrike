import { expect, it } from 'vitest';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import type { RenderState } from '@/engine/workers/types';
import { aiSlots, createHeadlessMatch, humanSlots } from './headlessMatch';

async function watch(localPlayerId?: string) {
  RenderStateWorldAdapter.resetInstance();
  const screen = RenderStateWorldAdapter.getInstance();
  const match = await createHeadlessMatch({
    map: 'battle_arena',
    slots: localPlayerId ? humanSlots(2) : aiSlots(2),
    localPlayerId,
    fogOfWar: true,
    onMessage: (message) => {
      if (message.type === 'renderState')
        screen.updateFromRenderState(message.state as RenderState);
    },
  });
  screen.setMapWidth(match.map.width);
  match.game.step();
  match.game.forceRenderStateUpdate();
  /** Whether a battle at the base of a player would be seen and heard. */
  const isBaseVisible = (index: number): boolean => {
    const { x, y } = match.map.spawns[index];
    return screen.isVisible(x, y);
  };
  const countOwners = (): number =>
    new Set(
      screen
        .getEntitiesWith('Unit')
        .map((entity) => entity.get<{ playerId: string }>('Selectable')?.playerId)
    ).size;
  return { ...match, isBaseVisible, countOwners };
}

it('hides nothing from those who watch computers play', async () => {
  const { isBaseVisible, countOwners } = await watch();
  expect([isBaseVisible(0), isBaseVisible(1)]).toEqual([true, true]);
  expect(countOwners()).toBe(2);
});

it('shows everything to a player who lost and goes on watching', async () => {
  const { game, isBaseVisible, countOwners } = await watch('player1');
  expect([isBaseVisible(0), isBaseVisible(1)]).toEqual([true, false]);
  expect(countOwners()).toBe(1);
  game.startSpectating();
  expect([isBaseVisible(0), isBaseVisible(1)]).toEqual([true, true]);
  expect(countOwners()).toBe(2);
});
