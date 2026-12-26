import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { Health } from '@/engine/components/Health';
import { Selectable } from '@/engine/components/Selectable';
import { aiSlots, createHeadlessMatch, runTicks } from './headlessMatch';

const RACES = ['dominion', 'synthesis', 'swarm', 'dominion'] as const;

afterEach(() => vi.restoreAllMocks());

describe('teams', () => {
  it('never lets allied computer players fight each other, even shoulder to shoulder', async () => {
    const slots = aiSlots(4, 'insane').map((slot, i) => ({
      ...slot,
      faction: RACES[i],
      team: i < 3 ? 1 : 2,
    }));
    const { game } = await createHeadlessMatch({ map: 'titans_colosseum', slots });

    // Three armies on the same spot, and the enemy right next to them
    const fighters = Object.values(UNIT_DEFINITIONS).filter(
      ({ attackDamage, isWorker, isNaval, isSuicidal }) =>
        attackDamage > 0 && !isWorker && !isNaval && !isSuicidal
    );
    RACES.forEach((race, player) => {
      const army = fighters.filter(({ faction }) => faction === race);
      army.forEach(({ id }, row) => {
        for (let i = 0; i < 3; i++) {
          const x = 97 + (player === 3 ? 16 : player * 3) + i;
          game.spawnUnit(id, x, 88 + row * 2.2, `player${player + 1}`);
        }
      });
    });

    const owners = new Map<Health, string>();
    const learnOwners = (): void => {
      for (const entity of game.world.getEntitiesWith('Health', 'Selectable')) {
        owners.set(entity.get<Health>('Health')!, entity.get<Selectable>('Selectable')!.playerId);
      }
    };
    const hurt = { allies: 0, enemies: 0 };
    const apply = Health.prototype.applyDamageRaw;
    vi.spyOn(Health.prototype, 'applyDamageRaw').mockImplementation(function (
      this: Health,
      ...args
    ) {
      const [amount, , attacker] = args;
      const owner = owners.get(this);
      if (attacker && owner && attacker !== owner) {
        const isAlly = game.getPlayerTeam(attacker) === game.getPlayerTeam(owner);
        hurt[isAlly ? 'allies' : 'enemies'] += amount;
      }
      return apply.apply(this, args);
    });

    for (let i = 0; i < 80; i++) {
      learnOwners();
      runTicks(game, 10);
    }
    expect(hurt.enemies).toBeGreaterThan(1000);
    expect(hurt.allies).toBe(0);
  }, 60_000);
});
