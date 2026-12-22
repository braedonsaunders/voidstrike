import { expect, it } from 'vitest';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { Velocity } from '@/engine/components/Velocity';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import type { RenderState } from '@/engine/workers/types';
import { createSandbox } from './headlessMatch';

it('tells the screen how fast units are, in meters per second', async () => {
  const box = await createSandbox();
  const { id } = box.spawnUnit('trooper', 'player1', -8);
  box.order('player1', {
    type: 'MOVE',
    entityIds: [id],
    targetPosition: { x: box.arena.x + 10, y: box.arena.y },
  });
  box.seconds(1.5);

  const units: unknown = Reflect.get(box.game, 'collectUnitRenderState').call(box.game);
  const screen = RenderStateWorldAdapter.getInstance();
  screen.updateFromRenderState({
    units,
    buildings: [],
    resources: [],
    projectiles: [],
  } as unknown as RenderState);
  const { x, y } = screen.getEntity(id)!.get<Velocity>('Velocity')!;
  // Clips of soldiers, legs of creatures and wheels are all played at this speed
  expect(Math.hypot(x, y) / UNIT_DEFINITIONS.trooper.speed).toBeCloseTo(1, 1);
});
