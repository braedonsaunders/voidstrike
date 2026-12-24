import { expect, it, vi } from 'vitest';
import { Building } from '@/engine/components/Building';
import { Resource } from '@/engine/components/Resource';
import { Selectable } from '@/engine/components/Selectable';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import { EnhancedAISystem } from '@/engine/systems/EnhancedAISystem';
import { aiSlots, createHeadlessMatch, runTicks, type HeadlessMatch } from './headlessMatch';

vi.setConfig({ testTimeout: 120_000 });

const TICKS_PER_SECOND = 20;

const ownedBy = (game: HeadlessMatch['game'], kind: 'Unit' | 'Building', playerId: string) =>
  game.world
    .getEntitiesWith(kind, 'Transform', 'Selectable')
    .filter((entity) => entity.get<Selectable>('Selectable')!.playerId === playerId);

it('computer players move on when the minerals at home are gone', async () => {
  const { game } = await createHeadlessMatch({
    map: 'contested_frontier',
    slots: aiSlots(2, 'hard'),
  });
  const [base] = ownedBy(game, 'Building', 'player1');
  const home = base.get<Transform>('Transform')!;
  for (const entity of game.world.getEntitiesWith('Resource', 'Transform')) {
    const resource = entity.get<Resource>('Resource')!;
    if (entity.get<Transform>('Transform')!.distanceTo(home) < 20) resource.amount = 1;
  }
  runTicks(game, 200 * TICKS_PER_SECOND);

  const bases = ownedBy(game, 'Building', 'player1').filter(
    (entity) => entity.get<Building>('Building')!.buildingId === 'headquarters'
  );
  expect(bases.length).toBeGreaterThan(1);
  const isMining = (entity: (typeof bases)[number]): boolean =>
    entity.get<Unit>('Unit')!.state === 'gathering';
  expect(ownedBy(game, 'Unit', 'player1').filter(isMining).length).toBeGreaterThan(8);
});

it('computer players attack again after a long time without a fight', async () => {
  const { game } = await createHeadlessMatch({ map: 'crystal_caverns', slots: aiSlots(2, 'hard') });
  const system = game.world.getSystem(EnhancedAISystem as never) as unknown as EnhancedAISystem;
  const tactics: object = Reflect.get(Reflect.get(system, 'coordinator'), 'tacticsManager');
  const lastFight: Map<string, number> = Reflect.get(tactics, 'lastEngagedTick');
  let longest = 0;
  let running = 0;
  for (let second = 0; second < 300; second++) {
    // As if the last fight had been ages ago
    lastFight.set('player1', -5000);
    runTicks(game, TICKS_PER_SECOND);
    // On the way there, with nobody to shoot at
    const isFighting = ownedBy(game, 'Unit', 'player1').some(
      (entity) => entity.get<Unit>('Unit')!.state === 'attacking'
    );
    const isMarching = !!system.getAIPlayer('player1')?.activeAttackOperation && !isFighting;
    running = isMarching ? running + 1 : 0;
    longest = Math.max(longest, running);
  }
  expect(longest).toBeGreaterThan(8);
});
